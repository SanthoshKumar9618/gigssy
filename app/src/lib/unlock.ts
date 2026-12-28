/**
 * The contact is already open (coming back to the screen, or from the inbox). Only the
 * application's status counts: since M6a a worker can see the address before opening it.
 */
export function alreadyUnlocked(job: { my_application_status?: string | null } | undefined) {
  return ["unlocked", "completed", "no_show"].includes(job?.my_application_status ?? "");
}
