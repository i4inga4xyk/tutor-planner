import { gfetch } from "./api";

/**
 * Creates a permanent Google Meet link for a new student.
 * accessType TRUSTED: people the tutor didn't invite have to "knock" and she admits them,
 * which is how she runs lessons today.
 */
export async function createMeetLink(): Promise<string> {
  const space = await gfetch<{ meetingUri: string }>("https://meet.googleapis.com/v2/spaces", {
    method: "POST",
    json: { config: { accessType: "TRUSTED" } },
  });
  return space.meetingUri;
}
