import type { HostedProject } from "@harrhy/maps-protocol";
import { clientEntry, type Handle } from "remix/component";
import { ProjectDetailHeader } from "./project-detail-header.tsx";
import { createWorldviewRpc, watchProject } from "./worldview-rpc.ts";

export const ProjectMaps = clientEntry(
  `file:///app/assets/project-maps.tsx#ProjectMaps`,
  function ProjectMapsComponent(handle: Handle<{ projectId: string }>) {
    let project: HostedProject | null = null;
    let signInRequired = false;
    let status = "Loading project…";

    handle.queueTask(() => {
      let subscription: { close(): void } | null = null;
      handle.signal.addEventListener("abort", () => subscription?.close(), {
        once: true,
      });
      void (async () => {
        try {
          const session = await createWorldviewRpc().session();
          if (handle.signal.aborted) return;
          if (!session.user) {
            signInRequired = true;
            status = "Sign in to open this project";
          } else {
            project = await createWorldviewRpc().getProject(
              handle.props.projectId,
            );
            if (handle.signal.aborted) return;
            document.title = `${project.name} · Worldview`;
            status = "";
            subscription = watchProject(handle.props.projectId, (next) => {
              if (next && !handle.signal.aborted) {
                project = next.project;
                document.title = `${project.name} · Worldview`;
                handle.update();
              }
            });
          }
        } catch (cause) {
          status = message(cause);
        }
        handle.update();
      })();
    });

    return () => (
      <section class="project-detail">
        <p id="projects-status" role="status">
          {status}
        </p>
        {signInRequired ? (
          <a
            id="projects-login"
            href={`/auth/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
            data-rmx-document
          >
            Sign in
          </a>
        ) : null}
        {project ? (
          <div>
            <ProjectDetailHeader project={project} section="maps" />
            <h2>Maps</h2>
            <div id="project-maps-list" class="project-list">
              {project.maps.length === 0
                ? "No maps in this project yet"
                : project.maps.map((map) => (
                    <div class="project-row">
                      <strong>{map.name}</strong>
                      <small>
                        {map.format === "quake" ? "Classic Quake" : "Valve 220"}
                      </small>
                      <div class="project-actions">
                        <a
                          href={`/editor?hostedMap=${encodeURIComponent(map.id)}`}
                          data-rmx-document
                        >
                          Open in editor
                        </a>
                        <a
                          href={`/?hostedProject=${encodeURIComponent(handle.props.projectId)}&hostedMap=${encodeURIComponent(map.id)}`}
                          data-rmx-document
                        >
                          View a build
                        </a>
                      </div>
                    </div>
                  ))}
            </div>
          </div>
        ) : null}
      </section>
    );
  },
);

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
