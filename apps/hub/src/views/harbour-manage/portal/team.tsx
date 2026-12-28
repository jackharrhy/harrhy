import { Button, Field, Input, Text } from "@harrhy/ui/native";
import type { Handle } from "remix/component";
import type {
  EnrichedHarbourEntity,
  HarbourActorCapabilities,
  HarbourManageSnapshot,
} from "../../../orbs/harbour/store/index.ts";
import { formatAccountLabel } from "../helpers.ts";
import { HarbourBadge, HarbourPageHeader, RecordThumb } from "../shell.tsx";
import {
  emptyStateStyles,
  flatRowStyles,
  formCardStyles,
  inlineFormStyles,
  inlineTwoFieldBarStyles,
  listCardStyles,
  rowActionsStyles,
  sectionHeadingStyles,
  SELECT_STYLE,
} from "../styles.ts";

export function PortalTeamTab(
  handle: Handle<{
    portalEntity: EnrichedHarbourEntity;
    capabilities: HarbourActorCapabilities;
    teamRows: HarbourManageSnapshot["roleTuples"];
    memberDirectory?: Record<string, { name: string; contact: string }>;
    basePath: string;
    actionPath: string;
  }>,
) {
  return () => {
    const {
      portalEntity,
      capabilities,
      teamRows,
      memberDirectory,
      basePath,
      actionPath,
    } = handle.props;

    return (
      <>
        <HarbourPageHeader
          title={`${portalEntity.entity_name} Team`}
          count={teamRows.length}
          description={`Manage who can review jobs and update ${portalEntity.entity_name}.`}
        />

        <div mix={formCardStyles}>
          <h2 mix={sectionHeadingStyles}>Invite Collaborator</h2>
          <form method="post" action={actionPath}>
            <input type="hidden" name="op" value="grantRole" />
            <input type="hidden" name="return_to" value={basePath} />
            <input type="hidden" name="tab" value="team" />
            <input
              type="hidden"
              name="entity_id"
              value={portalEntity.entity_id}
            />
            <div mix={inlineTwoFieldBarStyles}>
              <Field id="pteam-account" label="Account Handle">
                <Input
                  id="pteam-account"
                  name="subject_did"
                  required
                  placeholder="e.g. alex.example.com"
                />
              </Field>
              <Field id="pteam-role" label="Role">
                <select id="pteam-role" name="relation" style={SELECT_STYLE}>
                  <option value="moderator">Moderator</option>
                  {capabilities.isSuperadmin && (
                    <option value="admin">Admin</option>
                  )}
                </select>
              </Field>
              <div>
                <Button type="submit" variant="primary">
                  Add Person
                </Button>
              </div>
            </div>
          </form>
        </div>

        <div mix={listCardStyles}>
          {teamRows.length === 0 ? (
            <div mix={emptyStateStyles}>
              <Text tone="muted">
                No collaborators added for {portalEntity.entity_name} yet.
              </Text>
            </div>
          ) : (
            teamRows.map((member) => {
              const display = formatAccountLabel(
                member.subject_did,
                memberDirectory,
              );
              const canRemove =
                capabilities.isSuperadmin || member.relation === "moderator";
              return (
                <div
                  key={`${member.subject_did}:${member.relation}`}
                  mix={flatRowStyles}
                >
                  <div style="display:flex;align-items:center;gap:0.8rem;min-width:0">
                    <RecordThumb name={display.primary} />
                    <div style="display:flex;flex-direction:column;gap:0.12rem;min-width:0">
                      <strong style="font-size:0.88rem;font-weight:600">
                        {display.primary}
                      </strong>
                      {display.secondary && (
                        <span style="font-size:0.78rem;color:var(--hui-muted)">
                          {display.secondary}
                        </span>
                      )}
                    </div>
                  </div>
                  <div data-sh-actions="1" mix={rowActionsStyles}>
                    <HarbourBadge
                      tone={member.relation === "admin" ? "default" : "soft"}
                    >
                      {member.relation === "admin" ? "Admin" : "Moderator"}
                    </HarbourBadge>
                    {canRemove && (
                      <form
                        method="post"
                        action={actionPath}
                        mix={inlineFormStyles}
                      >
                        <input type="hidden" name="op" value="revokeRole" />
                        <input
                          type="hidden"
                          name="return_to"
                          value={basePath}
                        />
                        <input type="hidden" name="tab" value="team" />
                        <input
                          type="hidden"
                          name="entity_id"
                          value={portalEntity.entity_id}
                        />
                        <input
                          type="hidden"
                          name="relation"
                          value={member.relation}
                        />
                        <input
                          type="hidden"
                          name="subject_did"
                          value={member.subject_did}
                        />
                        <Button type="submit" variant="quiet">
                          Remove
                        </Button>
                      </form>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </>
    );
  };
}
