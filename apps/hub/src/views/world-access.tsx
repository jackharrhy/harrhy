import { Button, Heading, Input, Text } from "@harrhy/ui/native";
import { css } from "remix/component";
import type {
  Membership,
  MembershipChange,
  Room,
} from "../orbs/world-membership.ts";

export function worldAccess({
  room,
  did,
  access,
  delayed,
}: {
  room: Room;
  did: string;
  access: Membership | null;
  delayed: boolean;
}) {
  const row = css({
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
    flexWrap: "wrap",
  });
  const action = (
    name: MembershipChange["action"],
    label: string,
    subject?: string,
  ) => (
    <form method="post" action="/membership" mix={row}>
      <input type="hidden" name="room" value={room} />
      {subject ? (
        <input type="hidden" name="subject" value={subject} />
      ) : name === "invite" ? (
        <Input
          name="subject"
          required
          aria-label="Account ID"
          placeholder="Account ID"
        />
      ) : null}
      <Button type="submit" name="action" value={name} variant="secondary">
        {label}
      </Button>
    </form>
  );
  return (
    <section
      mix={css({ display: "grid", gap: "0.875rem", overflowWrap: "anywhere" })}
    >
      <Heading level={2}>Room access</Heading>
      <Text>Your account ID is {did}</Text>
      {delayed && (
        <Text>
          Access removed. The room was unreachable, so a connected editor may
          retain access until their lease expires.
        </Text>
      )}
      {!access ? (
        <Text>
          This room is open for visits. Editing is unavailable until the
          operator configures its owner.
        </Text>
      ) : access.owner ? (
        <>
          <Text>
            You own this room. Invite someone by account ID or ask them to sign
            in here and request access. They can accept the invitation on this
            page.
          </Text>
          {action("invite", "Invite to edit")}
          {access.members.map(({ id, relation }) => (
            <div key={id} mix={row}>
              <Text>
                {id} ·{" "}
                {relation === "requested"
                  ? "Requested access"
                  : relation === "invited"
                    ? "Invited"
                    : "Editor"}
              </Text>
              {relation === "requested" &&
                action("invite", "Invite to edit", id)}
              {action(
                "revoke",
                relation === "requested"
                  ? "Dismiss"
                  : relation === "invited"
                    ? "Cancel invite"
                    : "Revoke access",
                id,
              )}
            </div>
          ))}
        </>
      ) : access.edit ? (
        <>
          <Text>You can edit this room.</Text>
          {action("leave", "Give up editing")}
        </>
      ) : access.invited ? (
        <>
          <Text>You’ve been invited to edit this room.</Text>
          {action("accept", "Accept invitation")}
          {action("leave", "Decline")}
        </>
      ) : access.requested ? (
        <>
          <Text>Waiting for the owner to invite you.</Text>
          {action("leave", "Cancel request")}
        </>
      ) : (
        action("request", "Request to edit")
      )}
    </section>
  );
}
