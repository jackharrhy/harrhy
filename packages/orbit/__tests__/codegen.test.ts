import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_CODEGEN_HEADER,
  emitDrizzleModule,
  emitOperationsTs,
  emitOrbCatalogTs,
  emitReadPoliciesTs,
  emitRebacModelsTs,
  emitStateMachineTs,
  emitTopologyMarkdown,
  type OrbitFormalIr,
} from "../src/codegen/index.ts";

const SAMPLE_IR: OrbitFormalIr = {
  schemas: [
    {
      id: "tasks",
      sourceModule: "Tasks",
      tables: [
        {
          name: "tasks",
          tsIdent: "tasksTable",
          columns: [
            {
              name: "task_id",
              sqlType: "text",
              notNull: true,
              defaultVal: null,
            },
            {
              name: "status",
              sqlType: "text",
              notNull: true,
              defaultVal: '"open"',
              enumValues: ["open", "closed"],
            },
          ],
          pk: ["task_id"],
          uniqueCols: [],
          indexes: [{ name: "idx_tasks_status", columns: ["status"] }],
        },
      ],
      relations: [],
    },
  ],
  tables: [],
  relations: [],
  orbs: [
    {
      nodeId: "do:TasksOrb",
      label: "TasksOrb",
      className: "TasksOrbObject",
      binding: "TASKS_ORBS",
      worker: "api",
      tsModule: "./tasks-orb.ts",
      instancing: { kind: "singleton", name: "default" },
      stubFn: "getTasksStub",
      sqliteScope: "singleton DO SQLite",
      telemetryId: "tasks",
      pluginId: null,
      callable: true,
      cliCommand: "tasks",
      cliAliases: [],
      doc: "Manages tasks.",
      schedule: "none",
      watchdog: false,
      tickMs: 0,
      tables: [],
      relations: [],
      jobs: [],
    },
  ],
  rebacModels: {
    models: {
      tasks: {
        system: { admin: { kind: "direct" } },
      },
    },
  },
  machines: [
    {
      name: "TaskLifecycle",
      tsPrefix: "Task",
      ownerOrb: "do:TasksOrb",
      governs: [{ table: "tasks", column: "status" }],
      initialState: "open",
      states: ["open", "closed"],
      events: ["close"],
      transitions: [{ fromState: "open", event: "close", toState: "closed" }],
    },
  ],
  operations: [
    {
      id: "tasks",
      orbNodeId: "do:TasksOrb",
      title: "TasksOrb",
      summary: "Verified task mutations.",
      mutations: [
        {
          name: "upsertTask",
          group: "Tasks",
          description: "Upsert a task",
          kind: "upsert",
          table: "tasks",
          pk: "task_id",
          argRules: [{ field: "task_id", rule: { kind: "nonEmptyString" } }],
          guard: { objectType: "system", relation: "admin" },
          writes: ["tasks"],
          invalidates: ["tasks"],
          audits: true,
        },
      ],
    },
  ],
  readPolicies: [
    {
      id: "tasks",
      orbNodeId: "do:TasksOrb",
      systemId: "tasks",
      viewPolicies: [{ name: "tasks", policy: { kind: "public" } }],
      queryPolicies: [],
    },
  ],
  topology: {
    nodes: [
      { id: "do:TasksOrb", label: "TasksOrb", tier: "orb", sqliteScope: "DO" },
    ],
    edges: [],
    crossDbRefs: [],
    buckets: [],
    remoteDefaultS3Endpoint: "",
  },
  drt: {
    rebacScenarios: [],
    machineSuites: [],
    rowTransitions: [],
    parentMints: [],
  },
};

test("@harrhy/orbit/codegen emits generic Drizzle schemas, state machines, ops, ReBAC, catalog, and Markdown", () => {
  assert.match(DEFAULT_CODEGEN_HEADER, /OrbitFormal IR/);

  const schemaCode = emitDrizzleModule(SAMPLE_IR.schemas[0]!, {
    outPath: "tasks.gen.ts",
    schemaExportName: "tasksSchema",
  });
  assert.match(schemaCode, /export const tasksTable = sqliteTable/);
  assert.match(schemaCode, /export const tasksSchema =/);

  const machineCode = emitStateMachineTs(SAMPLE_IR.machines[0]!);
  assert.match(machineCode, /export function transitionTask/);

  const opsCode = emitOperationsTs(
    SAMPLE_IR.operations[0]!,
    SAMPLE_IR.readPolicies[0],
    { exportName: "TASKS_OPERATIONS", nameTypeExport: "TaskOpName" },
  );
  assert.match(opsCode, /function validateUpsertTaskInput/);
  assert.match(opsCode, /export const TASKS_OPERATIONS =/);
  assert.match(opsCode, /export const TASKS_VIEW_POLICIES/);

  const rebacCode = emitRebacModelsTs(SAMPLE_IR);
  assert.match(rebacCode, /export const TASKS_REBAC_MODEL: RebacModel =/);

  const policiesCode = emitReadPoliciesTs(SAMPLE_IR);
  assert.match(policiesCode, /export const TASKS_VIEW_POLICIES/);

  const catalogCode = emitOrbCatalogTs(SAMPLE_IR);
  assert.match(catalogCode, /readonly worker: "api";/);
  assert.match(catalogCode, /"do:TasksOrb"/);

  const md = emitTopologyMarkdown(SAMPLE_IR);
  assert.match(md, /# System Topology & Canonical Schema Catalog/);
  assert.match(md, /TaskLifecycle/);
});
