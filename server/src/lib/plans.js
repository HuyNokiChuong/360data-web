export const PLAN_CATALOG = {
  starter: {
    key: "starter",
    name: "Starter",
    platformFeeMonthly: 299,
    seatFeeMonthly: 25,
    includedEventsMonthly: 2000000,
    support: "Business hours",
    features: [
      "1 workspace",
      "Up to 10 seats",
      "Core dashboards",
      "Email support"
    ]
  },
  growth: {
    key: "growth",
    name: "Growth",
    platformFeeMonthly: 999,
    seatFeeMonthly: 39,
    includedEventsMonthly: 10000000,
    support: "Priority",
    features: [
      "5 workspaces",
      "Up to 50 seats",
      "Advanced governance",
      "Automation + alerts"
    ]
  },
  enterprise: {
    key: "enterprise",
    name: "Enterprise",
    platformFeeMonthly: 3000,
    seatFeeMonthly: 59,
    includedEventsMonthly: 50000000,
    support: "Dedicated CSM + SLA",
    features: [
      "Unlimited workspaces",
      "SAML / SSO",
      "Audit logs",
      "Custom contract + DPA"
    ]
  }
};

export const PLAN_KEYS = Object.keys(PLAN_CATALOG);

export function normalizePlanKey(input) {
  const key = String(input || "").trim().toLowerCase();
  if (PLAN_KEYS.includes(key)) {
    return key;
  }

  return "starter";
}

export function getPlan(planKey) {
  return PLAN_CATALOG[normalizePlanKey(planKey)];
}

export function getPublicPlans() {
  return PLAN_KEYS.map((key) => {
    const plan = PLAN_CATALOG[key];
    return {
      key: plan.key,
      name: plan.name,
      platformFeeMonthly: plan.platformFeeMonthly,
      seatFeeMonthly: plan.seatFeeMonthly,
      includedEventsMonthly: plan.includedEventsMonthly,
      support: plan.support,
      features: plan.features
    };
  });
}
