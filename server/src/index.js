import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import Stripe from "stripe";
import { z } from "zod";
import {
  addUsage,
  getAllLicenses,
  getLicense,
  hasProcessedEvent,
  markEventProcessed,
  resolveWorkspaceByStripeIds,
  updateSeats,
  upsertLicense
} from "./lib/license-store.js";
import { getPlan, getPublicPlans, normalizePlanKey, PLAN_KEYS } from "./lib/plans.js";

dotenv.config();

const PORT = Number(process.env.PORT || 3301);
const FRONTEND_URL = process.env.FRONTEND_URL || "http://127.0.0.1:4173";
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";

const PRICE_ID_BY_PLAN = {
  starter: process.env.STRIPE_PRICE_STARTER || "",
  growth: process.env.STRIPE_PRICE_GROWTH || "",
  enterprise: process.env.STRIPE_PRICE_ENTERPRISE || ""
};

const PLAN_BY_PRICE_ID = Object.entries(PRICE_ID_BY_PLAN).reduce((acc, [planKey, priceId]) => {
  if (priceId) {
    acc[priceId] = planKey;
  }
  return acc;
}, {});

const stripe = STRIPE_SECRET_KEY
  ? new Stripe(STRIPE_SECRET_KEY, {
      appInfo: {
        name: "360data-solutions SaaS Starter",
        version: "1.0.0"
      }
    })
  : null;

const app = express();
app.use(cors({ origin: true }));
app.use((_, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

function isoFromUnix(unixTs) {
  if (!unixTs) {
    return null;
  }
  return new Date(Number(unixTs) * 1000).toISOString();
}

function mapSubscriptionStatus(status) {
  switch (status) {
    case "trialing":
      return "trialing";
    case "active":
      return "active";
    case "past_due":
      return "past_due";
    case "unpaid":
      return "unpaid";
    case "canceled":
      return "canceled";
    case "incomplete":
    case "incomplete_expired":
      return "incomplete";
    default:
      return "pending";
  }
}

function getPlanFromPriceId(priceId) {
  return normalizePlanKey(PLAN_BY_PRICE_ID[priceId] || "starter");
}

function estimateMonthlyRevenue(license) {
  const plan = getPlan(license.plan);
  const seats = Number(license.seats || 1);
  return plan.platformFeeMonthly + plan.seatFeeMonthly * seats;
}

function assertStripeEnabled(res) {
  if (!stripe) {
    res.status(503).json({
      error: "Stripe is not configured. Set STRIPE_SECRET_KEY in /server/.env"
    });
    return false;
  }

  return true;
}

app.get("/api/health", (_, res) => {
  res.json({
    ok: true,
    service: "360data-solutions-billing-api",
    stripeConfigured: Boolean(stripe),
    webhookConfigured: Boolean(STRIPE_WEBHOOK_SECRET),
    at: new Date().toISOString()
  });
});

app.get("/api/plans", (_, res) => {
  res.json({
    plans: getPublicPlans().map((plan) => ({
      ...plan,
      stripePriceConfigured: Boolean(PRICE_ID_BY_PLAN[plan.key])
    }))
  });
});

app.get("/api/admin/licenses", (_, res) => {
  const licenses = getAllLicenses();
  res.json({ licenses });
});

app.get("/api/admin/licenses/:workspaceId", (req, res) => {
  const license = getLicense(req.params.workspaceId);
  if (!license) {
    res.status(404).json({ error: "License not found" });
    return;
  }
  res.json({ license });
});

app.get("/api/admin/summary", (_, res) => {
  const licenses = getAllLicenses();
  const activeLicenses = licenses.filter((item) => item.status === "active");
  const trialLicenses = licenses.filter((item) => item.status === "trialing");
  const monthlyRecurringRevenue = activeLicenses.reduce(
    (sum, license) => sum + estimateMonthlyRevenue(license),
    0
  );

  res.json({
    summary: {
      totalLicenses: licenses.length,
      activeLicenses: activeLicenses.length,
      trialLicenses: trialLicenses.length,
      monthlyRecurringRevenue
    }
  });
});

app.post("/api/webhooks/stripe", express.raw({ type: "application/json" }), (req, res) => {
  if (!assertStripeEnabled(res)) {
    return;
  }

  if (!STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({
      error: "Missing STRIPE_WEBHOOK_SECRET in /server/.env"
    });
    return;
  }

  const signature = req.headers["stripe-signature"];
  if (!signature) {
    res.status(400).json({ error: "Missing stripe-signature header" });
    return;
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    res.status(400).json({ error: `Webhook signature verification failed: ${error.message}` });
    return;
  }

  if (hasProcessedEvent(event.id)) {
    res.json({ received: true, duplicate: true });
    return;
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const workspaceId = session.metadata?.workspaceId || session.client_reference_id;
        if (!workspaceId) {
          break;
        }

        const planKey = normalizePlanKey(session.metadata?.plan);
        const plan = getPlan(planKey);

        upsertLicense(workspaceId, {
          workspaceId,
          plan: planKey,
          status: "active",
          seats: 1,
          eventsIncluded: plan.includedEventsMonthly,
          stripeCustomerId: session.customer || null,
          stripeSubscriptionId: session.subscription || null
        });
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object;
        const lineItem = sub.items?.data?.[0];
        const priceId = lineItem?.price?.id;
        const workspaceFromIndex = resolveWorkspaceByStripeIds({
          customerId: sub.customer,
          subscriptionId: sub.id
        });
        const workspaceId = sub.metadata?.workspaceId || workspaceFromIndex;
        if (!workspaceId) {
          break;
        }

        const planKey = normalizePlanKey(sub.metadata?.plan || getPlanFromPriceId(priceId));
        const plan = getPlan(planKey);

        upsertLicense(workspaceId, {
          workspaceId,
          plan: planKey,
          status: mapSubscriptionStatus(sub.status),
          seats: Number(lineItem?.quantity || 1),
          eventsIncluded: plan.includedEventsMonthly,
          stripeCustomerId: sub.customer || null,
          stripeSubscriptionId: sub.id || null,
          currentPeriodStart: isoFromUnix(sub.current_period_start),
          currentPeriodEnd: isoFromUnix(sub.current_period_end),
          cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end)
        });
        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object;
        const workspaceId = resolveWorkspaceByStripeIds({
          customerId: invoice.customer,
          subscriptionId: invoice.subscription
        });

        if (workspaceId) {
          upsertLicense(workspaceId, {
            status: "past_due",
            lastInvoiceFailureAt: new Date().toISOString()
          });
        }
        break;
      }

      case "invoice.payment_succeeded": {
        const invoice = event.data.object;
        const workspaceId = resolveWorkspaceByStripeIds({
          customerId: invoice.customer,
          subscriptionId: invoice.subscription
        });
        if (workspaceId) {
          upsertLicense(workspaceId, {
            status: "active",
            lastInvoicePaidAt: new Date().toISOString()
          });
        }
        break;
      }

      default:
        break;
    }

    markEventProcessed(event.id);
    res.json({ received: true });
  } catch (error) {
    res.status(500).json({
      error: "Webhook handler failed",
      detail: error.message
    });
  }
});

app.use(express.json({ limit: "1mb" }));

const checkoutSchema = z.object({
  workspaceId: z.string().min(3),
  email: z.string().email(),
  plan: z.enum(PLAN_KEYS)
});

app.post("/api/billing/create-checkout-session", async (req, res) => {
  if (!assertStripeEnabled(res)) {
    return;
  }

  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const { workspaceId, email, plan } = parsed.data;
  const priceId = PRICE_ID_BY_PLAN[plan];

  if (!priceId) {
    res.status(400).json({
      error: `Missing Stripe price id for ${plan}. Configure STRIPE_PRICE_${plan.toUpperCase()}`
    });
    return;
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer_email: email,
      line_items: [{ price: priceId, quantity: 1 }],
      allow_promotion_codes: true,
      metadata: { workspaceId, plan },
      subscription_data: {
        metadata: { workspaceId, plan }
      },
      success_url: `${FRONTEND_URL}/pricing.html?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${FRONTEND_URL}/pricing.html?checkout=cancelled`
    });

    res.json({
      url: session.url,
      sessionId: session.id
    });
  } catch (error) {
    res.status(500).json({
      error: "Failed to create checkout session",
      detail: error.message
    });
  }
});

const portalSchema = z.object({
  workspaceId: z.string().min(3)
});

app.post("/api/billing/create-portal-session", async (req, res) => {
  if (!assertStripeEnabled(res)) {
    return;
  }

  const parsed = portalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const license = getLicense(parsed.data.workspaceId);
  if (!license?.stripeCustomerId) {
    res.status(404).json({
      error: "No Stripe customer found for workspace. Complete checkout first."
    });
    return;
  }

  try {
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: license.stripeCustomerId,
      return_url: `${FRONTEND_URL}/admin.html?workspace=${encodeURIComponent(parsed.data.workspaceId)}`
    });

    res.json({ url: portalSession.url });
  } catch (error) {
    res.status(500).json({
      error: "Failed to create billing portal session",
      detail: error.message
    });
  }
});

const seedSchema = z.object({
  plan: z.enum(PLAN_KEYS).default("starter"),
  status: z.string().min(1).default("active"),
  seats: z.number().int().min(1).default(5),
  eventsUsed: z.number().int().min(0).default(0)
});

app.post("/api/admin/licenses/:workspaceId/bootstrap", (req, res) => {
  const workspaceId = req.params.workspaceId;
  const parsed = seedSchema.safeParse({
    plan: req.body?.plan ?? "starter",
    status: req.body?.status ?? "active",
    seats: Number(req.body?.seats ?? 5),
    eventsUsed: Number(req.body?.eventsUsed ?? 0)
  });

  if (!parsed.success) {
    res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const plan = getPlan(data.plan);

  const license = upsertLicense(workspaceId, {
    workspaceId,
    plan: data.plan,
    status: data.status,
    seats: data.seats,
    eventsUsed: data.eventsUsed,
    eventsIncluded: plan.includedEventsMonthly,
    currentPeriodStart: new Date().toISOString(),
    currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  });

  res.json({ license });
});

const seatSchema = z.object({
  delta: z.number().int().min(-500).max(500)
});

app.post("/api/admin/licenses/:workspaceId/seats", (req, res) => {
  const parsed = seatSchema.safeParse({ delta: Number(req.body?.delta) });
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const license = updateSeats(req.params.workspaceId, parsed.data.delta);
  if (!license) {
    res.status(404).json({ error: "License not found" });
    return;
  }

  res.json({ license });
});

const usageSchema = z.object({
  eventsDelta: z.number().int().min(0)
});

app.post("/api/admin/licenses/:workspaceId/usage", (req, res) => {
  const parsed = usageSchema.safeParse({ eventsDelta: Number(req.body?.eventsDelta) });
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const license = addUsage(req.params.workspaceId, parsed.data.eventsDelta);
  if (!license) {
    res.status(404).json({ error: "License not found" });
    return;
  }

  res.json({ license });
});

app.listen(PORT, () => {
  console.log(
    `[billing-api] listening on http://127.0.0.1:${PORT} | frontend=${FRONTEND_URL} | stripe=${Boolean(stripe)}`
  );
});
