import { randomBytes } from "node:crypto";

// In-memory challenge store (in production, use Redis with TTL)
const challengeStore = new Map<string, { userId: string; expiresAt: number }>();

// Clean up expired challenges periodically
setInterval(() => {
  const now = Date.now();
  for (const [id, challenge] of challengeStore) {
    if (challenge.expiresAt < now) challengeStore.delete(id);
  }
}, 60_000).unref();

export function createChallenge(userId: string): string {
  const challengeId = randomBytes(16).toString("hex");
  challengeStore.set(challengeId, { userId, expiresAt: Date.now() + 300_000 });
  return challengeId;
}

export function getChallenge(
  challengeId: string,
): { userId: string; expiresAt: number } | null {
  const challenge = challengeStore.get(challengeId);
  if (!challenge || challenge.expiresAt < Date.now()) {
    challengeStore.delete(challengeId);
    return null;
  }
  return challenge;
}

export function deleteChallenge(challengeId: string): void {
  challengeStore.delete(challengeId);
}
