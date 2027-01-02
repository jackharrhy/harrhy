import type {
  IrReadPolicyCatalog,
  OperationTarget,
  OrbitFormalIr,
  SchemaTarget,
} from "./types.ts";
import {
  type EmitDrizzleOptions,
  emitDrizzleModule,
  type EmitOperationsOptions,
  emitOperationsTs,
  emitStateMachineTs,
} from "./emitters.ts";

export * from "./types.ts";
export * from "./emitters.ts";
export * from "./markdown.ts";

function buildStorageColumnBrandsBySchema(
  ir: OrbitFormalIr,
): Map<string, Map<string, string[]>> {
  // Map orbNodeId -> set of tableNames owned by that orb
  const orbTables = new Map<string, Set<string>>();
  for (const orb of ir.orbs) {
    orbTables.set(orb.nodeId, new Set(orb.tables.map((t) => t.name)));
  }

  // Map schemaId -> ("tableName.colName" -> ruleIds[])
  const bySchema = new Map<string, Map<string, string[]>>();
  const prefixes = ir.topology.bucketPrefixes ?? [];
  for (const schema of ir.schemas) {
    const schemaTableNames = new Set(schema.tables.map((t) => t.name));
    const colMap = new Map<string, string[]>();
    for (const bp of prefixes) {
      if (bp.ownership.kind === "staticAssets") continue;
      for (const src of bp.ownership.sources) {
        if (!schemaTableNames.has(src.tableName)) continue;
        const ownedByOrb = orbTables.get(src.orbNodeId);
        if (ownedByOrb && !ownedByOrb.has(src.tableName)) continue;
        const key = `${src.tableName}.${src.colName}`;
        const list = colMap.get(key) ?? [];
        if (!list.includes(bp.id)) list.push(bp.id);
        colMap.set(key, list);
      }
    }
    if (colMap.size > 0) {
      bySchema.set(schema.id, colMap);
    }
  }
  return bySchema;
}

export function emitMappedSchemas(
  ir: OrbitFormalIr,
  targets: Readonly<Record<string, SchemaTarget>>,
  options?: EmitDrizzleOptions,
): Array<[string, string]> {
  const brandsBySchema = buildStorageColumnBrandsBySchema(ir);
  return ir.schemas.map((schema) => {
    const target = targets[schema.id];
    if (!target) {
      throw new Error(`Unmapped schema '${schema.id}'`);
    }
    const mergedOptions: EmitDrizzleOptions = {
      ...options,
      storageColumnBrands:
        options?.storageColumnBrands ?? brandsBySchema.get(schema.id),
    };
    return [target.outPath, emitDrizzleModule(schema, target, mergedOptions)];
  });
}

export function emitMappedStateMachines(
  ir: OrbitFormalIr,
  targets: Readonly<Record<string, string>>,
  options?: { readonly header?: string },
): Array<[string, string]> {
  return ir.machines.map((machine) => {
    const outPath = targets[machine.tsPrefix];
    if (!outPath) {
      throw new Error(`Unmapped state machine '${machine.tsPrefix}'`);
    }
    return [outPath, emitStateMachineTs(machine, options)];
  });
}

export function emitMappedOperations(
  ir: OrbitFormalIr,
  targets: Readonly<Record<string, OperationTarget>>,
  options?: EmitOperationsOptions,
): Array<[string, string]> {
  const readPoliciesById = new Map<string, IrReadPolicyCatalog>(
    ir.readPolicies.map((rp) => [rp.id, rp]),
  );
  return ir.operations.map((catalog) => {
    const target = targets[catalog.id];
    if (!target) {
      throw new Error(`Unmapped mutation catalog '${catalog.id}'`);
    }
    const readCatalog = readPoliciesById.get(target.readPolicyId ?? catalog.id);
    return [
      target.outPath,
      emitOperationsTs(catalog, readCatalog, target, options),
    ];
  });
}
