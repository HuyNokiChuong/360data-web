import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.resolve(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "licenses.json");

function ensureStoreFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    const initial = {
      workspaces: {},
      index: {
        byCustomerId: {},
        bySubscriptionId: {}
      },
      processedEvents: []
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), "utf8");
  }
}

function loadStore() {
  ensureStoreFile();
  const raw = fs.readFileSync(DATA_FILE, "utf8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Failed to parse ${DATA_FILE}: ${error.message}`);
  }
}

function saveStore(store) {
  ensureStoreFile();
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), "utf8");
}

function nowIso() {
  return new Date().toISOString();
}

function sanitizeLicense(license) {
  const seatCount = Number(license.seats || 0);
  const eventsUsed = Number(license.eventsUsed || 0);
  const eventsIncluded = Number(license.eventsIncluded || 0);

  return {
    ...license,
    seats: seatCount < 1 ? 1 : seatCount,
    eventsUsed: eventsUsed < 0 ? 0 : eventsUsed,
    eventsIncluded: eventsIncluded < 0 ? 0 : eventsIncluded
  };
}

export function getAllLicenses() {
  const store = loadStore();
  return Object.values(store.workspaces).sort((a, b) =>
    (b.updatedAt || "").localeCompare(a.updatedAt || "")
  );
}

export function getLicense(workspaceId) {
  const store = loadStore();
  return store.workspaces[workspaceId] || null;
}

export function upsertLicense(workspaceId, patch) {
  const store = loadStore();
  const existing = store.workspaces[workspaceId] || {
    workspaceId,
    createdAt: nowIso(),
    eventsUsed: 0
  };

  const merged = sanitizeLicense({
    ...existing,
    ...patch,
    workspaceId,
    updatedAt: nowIso()
  });

  store.workspaces[workspaceId] = merged;

  if (merged.stripeCustomerId) {
    store.index.byCustomerId[merged.stripeCustomerId] = workspaceId;
  }

  if (merged.stripeSubscriptionId) {
    store.index.bySubscriptionId[merged.stripeSubscriptionId] = workspaceId;
  }

  saveStore(store);
  return merged;
}

export function resolveWorkspaceByStripeIds({ customerId, subscriptionId }) {
  const store = loadStore();
  if (subscriptionId && store.index.bySubscriptionId[subscriptionId]) {
    return store.index.bySubscriptionId[subscriptionId];
  }

  if (customerId && store.index.byCustomerId[customerId]) {
    return store.index.byCustomerId[customerId];
  }

  return null;
}

export function updateSeats(workspaceId, delta) {
  const current = getLicense(workspaceId);
  if (!current) {
    return null;
  }

  const nextSeats = Math.max(1, Number(current.seats || 1) + Number(delta || 0));
  return upsertLicense(workspaceId, { seats: nextSeats });
}

export function addUsage(workspaceId, eventsDelta) {
  const current = getLicense(workspaceId);
  if (!current) {
    return null;
  }

  const nextEventsUsed = Math.max(
    0,
    Number(current.eventsUsed || 0) + Math.max(0, Number(eventsDelta || 0))
  );
  return upsertLicense(workspaceId, { eventsUsed: nextEventsUsed });
}

export function markEventProcessed(eventId) {
  const store = loadStore();
  if (store.processedEvents.includes(eventId)) {
    return false;
  }

  store.processedEvents.push(eventId);
  if (store.processedEvents.length > 5000) {
    store.processedEvents = store.processedEvents.slice(-2000);
  }
  saveStore(store);
  return true;
}

export function hasProcessedEvent(eventId) {
  const store = loadStore();
  return store.processedEvents.includes(eventId);
}
