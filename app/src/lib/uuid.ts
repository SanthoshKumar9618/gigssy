/**
 * A random UUID (version 4) for ids the server parses as a UUID, such as a chat message's
 * client_msg_id. Hermes has no crypto.randomUUID, and this id is not a secret: it only has to
 * differ from this person's other messages. For the Idempotency-Key header use
 * makeIdempotencyKey (any short text is fine there).
 */
export function makeUuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
