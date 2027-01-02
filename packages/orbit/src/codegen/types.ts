export type SqlType = "text" | "integer" | "real";

export interface IrColumnSpec {
  readonly name: string;
  readonly sqlType: SqlType;
  readonly notNull: boolean;
  readonly defaultVal: string | null;
  readonly tsType: string | null;
  readonly enumValues?: readonly string[];
  readonly notBlank?: boolean;
}

export interface IrIndexSpec {
  readonly name: string;
  readonly columns: readonly string[];
}

export interface IrTableSpec {
  readonly name: string;
  readonly tsIdent: string;
  readonly columns: readonly IrColumnSpec[];
  readonly pk: readonly string[];
  readonly uniqueCols: readonly string[];
  readonly indexes: readonly IrIndexSpec[];
  readonly appendOnly?: boolean;
}

export type ForeignKeyAction =
  | "cascade"
  | "set null"
  | "restrict"
  | "no action"
  | "set default";

export interface IrTableRelSpec {
  readonly fromTable: string;
  readonly fromCol: string;
  readonly toTable: string;
  readonly toCol: string;
  readonly label: string;
  readonly cardinality: "oneToMany" | "oneToOne" | "manyToMany";
  readonly enforcedFk: boolean;
  readonly onDelete?: ForeignKeyAction | null;
}

export interface IrDomainSchema {
  readonly id: string;
  readonly sourceModule: string;
  readonly tables: readonly IrTableSpec[];
  readonly relations: readonly IrTableRelSpec[];
}

export interface IrTransition {
  readonly fromState: string;
  readonly event: string;
  readonly toState: string;
}

export interface IrMachineSpec {
  readonly name: string;
  readonly tsPrefix: string;
  readonly ownerOrb: string;
  readonly governsTable: string;
  readonly initialState: string;
  readonly states: readonly string[];
  readonly events: readonly string[];
  readonly transitions: readonly IrTransition[];
}

export interface IrOwnerTupleSpec {
  readonly objectType: string;
  readonly relation: string;
  readonly subjectType: string;
  readonly subjectCol: string;
}

export type IrArgRule =
  | { readonly kind: "nonEmptyString" }
  | { readonly kind: "trimmedDid" }
  | {
      readonly kind: "enumValues";
      readonly values: readonly string[];
      readonly optional?: boolean;
      readonly authError?: boolean;
    };

export interface IrArgRuleEntry {
  readonly field: string;
  readonly rule: IrArgRule;
}

export type IrReadPolicy =
  | { readonly kind: "public" }
  | { readonly kind: "authenticated" }
  | { readonly kind: "operator" }
  | {
      readonly kind: "capability";
      readonly objectType: string;
      readonly relation: string;
      readonly objectId?: string;
    };

export interface IrViewPolicySpec {
  readonly name: string;
  readonly policy: IrReadPolicy;
}

export interface IrReadPolicyCatalog {
  readonly id: string;
  readonly orbNodeId: string;
  readonly systemId: string;
  readonly viewPolicies: readonly IrViewPolicySpec[];
  readonly queryPolicies: readonly IrViewPolicySpec[];
}

export interface IrMutationSpec {
  readonly name: string;
  readonly group: string;
  readonly description: string;
  readonly kind: "upsert" | "delete" | "custom";
  readonly table?: string;
  readonly pk?: string;
  readonly lockedCols?: readonly string[];
  readonly scopeCol?: string;
  readonly ownerTuple?: IrOwnerTupleSpec;
  readonly argRules?: readonly IrArgRuleEntry[];
  readonly guard: { readonly objectType: string; readonly relation: string };
  readonly writes: readonly string[];
  readonly invalidates: readonly string[];
  readonly audits: boolean;
}

export interface IrMutationCatalog {
  readonly id: string;
  readonly orbNodeId: string;
  readonly title: string;
  readonly summary: string;
  readonly mutations: readonly IrMutationSpec[];
}

export type IrOrbInstancing =
  | { readonly kind: "singleton"; readonly name: string }
  | {
      readonly kind: "keyed";
      readonly prefix: string;
      readonly param: string;
    }
  | { readonly kind: "custom" };

export interface IrJobSpec {
  readonly name: string;
  readonly everyMs: number;
  readonly calls: string | null;
  readonly minIntervalMs: number;
}

export interface IrOrbSpec {
  readonly nodeId: string;
  readonly label: string;
  readonly className: string;
  readonly binding: string;
  readonly worker: string;
  readonly tsModule: string;
  readonly instancing: IrOrbInstancing;
  readonly stubFn: string | null;
  readonly sqliteScope: string;
  readonly telemetryId: string;
  readonly pluginId: string | null;
  readonly callable: boolean;
  readonly cliCommand: string | null;
  readonly cliAliases: readonly string[];
  readonly doc: string;
  readonly schedule: "none" | "custom" | "jobs";
  readonly watchdog: boolean;
  readonly tickMs: number;
  readonly tables: readonly IrTableSpec[];
  readonly relations: readonly IrTableRelSpec[];
  readonly jobs: readonly IrJobSpec[];
}

export type IrNodeTier = "edge" | "app" | "orb" | "storage" | "external";

export interface IrTopologyNode {
  readonly id: string;
  readonly label: string;
  readonly tier: IrNodeTier;
  readonly sqliteScope: string | null;
}

export interface IrTopologyEdge {
  readonly from: string;
  readonly to: string;
  readonly protocol: string;
  readonly label: string;
}

export interface IrCrossDbRef {
  readonly fromOrb: string;
  readonly fromTable: string;
  readonly fromCol: string;
  readonly toNodeId: string;
  readonly toDetail: string;
  readonly note: string;
}

export interface IrBucketSpec {
  readonly binding: string;
  readonly bucketName: string;
  readonly nodeId: string;
  readonly tier: "vps" | "remote";
}

export type IrKeyTransform =
  | { readonly kind: "identity" }
  | {
      readonly kind: "rewritePrefix";
      readonly fromPrefix: string;
      readonly toPrefix: string;
    };

export type IrOrbTarget =
  | { readonly kind: "instance"; readonly name: string }
  | { readonly kind: "allInstances" };

export interface IrBlobColumnSource {
  readonly orbNodeId: string;
  readonly target: IrOrbTarget;
  readonly tableName: string;
  readonly colName: string;
  readonly transform: IrKeyTransform;
}

export type IrSidecarRule =
  | { readonly kind: "appendSuffix"; readonly suffix: string }
  | {
      readonly kind: "replaceExt";
      readonly fromExt: string;
      readonly toExt: string;
    };

export interface IrPrefixSegmentRef {
  readonly orbNodeId: string;
  readonly target: IrOrbTarget;
  readonly tableName: string;
  readonly colName: string;
}

export type IrBlobOwnership =
  | {
      readonly kind: "tracked";
      readonly sources: readonly IrBlobColumnSource[];
      readonly sidecars: readonly IrSidecarRule[];
      readonly segmentRef: IrPrefixSegmentRef | null;
    }
  | {
      readonly kind: "timeSeriesArchive";
      readonly sources: readonly IrBlobColumnSource[];
      readonly coldBucket: string | null;
    }
  | { readonly kind: "staticAssets" };

export type IrContentExtractor =
  | { readonly kind: "teacmsMarkdown"; readonly siteId: string }
  | { readonly kind: "teacmsChromeJson"; readonly siteId: string }
  | { readonly kind: "refBoardUrls"; readonly siteId: string };

export interface IrContentUrlRule {
  readonly orbNodeId: string;
  readonly target: IrOrbTarget;
  readonly tableName: string;
  readonly columns: readonly string[];
  readonly extractor: IrContentExtractor;
  readonly canonicalPrefix: string;
  readonly forbiddenLegacyPrefixes: readonly string[];
}

export type IrCapabilityTarget =
  | { readonly kind: "systemOrStatic"; readonly objectId: string | null }
  | { readonly kind: "fromLeadingSegment" }
  | { readonly kind: "anyInstance" };

export type IrWritePolicy =
  | { readonly kind: "orbInternal" }
  | { readonly kind: "operator" }
  | { readonly kind: "authenticated"; readonly scopedToActor: boolean }
  | {
      readonly kind: "capability";
      readonly modelId: string;
      readonly objectType: string;
      readonly relation: string;
      readonly target: IrCapabilityTarget;
    };

export type IrTimePartitionStyle = "isoDay" | "slashYmd";

export type IrBlobKeyShape =
  | { readonly kind: "flatFile" }
  | { readonly kind: "nestedPath" }
  | { readonly kind: "scopedSegment"; readonly segmentName: string }
  | {
      readonly kind: "timePartitioned";
      readonly scopeSegment: string | null;
      readonly style: IrTimePartitionStyle;
    };

export type IrBucketReadPolicy = "public" | "authenticated" | "sameAsWrite";

export interface IrBucketPrefixSpec {
  readonly id: string;
  readonly bucketName: string;
  readonly prefix: string;
  readonly parentRuleId: string | null;
  readonly ownership: IrBlobOwnership;
  readonly contentRules: readonly IrContentUrlRule[];
  readonly graceHours: number;
  readonly auditSchedule: "daily" | "onDemand";
  readonly writePolicy?: IrWritePolicy;
  readonly readPolicy?: IrBucketReadPolicy;
  readonly keyShape?: IrBlobKeyShape;
  readonly publicUrlPrefix?: string | null;
  readonly allowActiveContent?: boolean;
  readonly maxBytes?: number | null;
  readonly immutable?: boolean;
  readonly allowedContentTypes?: readonly string[];
  readonly allowedExtensions?: readonly string[];
}

export interface IrStorageDrtVectors {
  readonly matchPrefixCases: readonly {
    readonly bucketName: string;
    readonly key: string;
    readonly expectedRuleId: string | null;
  }[];
  readonly transformCases: readonly {
    readonly label: string;
    readonly transform: IrKeyTransform;
    readonly raw: string;
    readonly expectedApplied: string;
    readonly expectedInverted: string;
  }[];
  readonly activeAssetCases: readonly {
    readonly filename: string;
    readonly contentType: string | null;
    readonly expectedActive: boolean;
  }[];
}

export interface OrbitFormalIr {
  readonly schemas: readonly IrDomainSchema[];
  readonly tables: readonly IrTableSpec[];
  readonly relations: readonly IrTableRelSpec[];
  readonly orbs: readonly IrOrbSpec[];
  readonly rebacModels: {
    readonly models: Readonly<Record<string, unknown>>;
    readonly [extraKey: string]: unknown;
  };
  readonly machines: readonly IrMachineSpec[];
  readonly operations: readonly IrMutationCatalog[];
  readonly readPolicies: readonly IrReadPolicyCatalog[];
  readonly topology: {
    readonly nodes: readonly IrTopologyNode[];
    readonly edges: readonly IrTopologyEdge[];
    readonly crossDbRefs: readonly IrCrossDbRef[];
    readonly buckets: readonly IrBucketSpec[];
    readonly infraBuckets?: readonly IrBucketSpec[];
    readonly bucketPrefixes?: readonly IrBucketPrefixSpec[];
    readonly remoteDefaultS3Endpoint: string;
  };
  readonly drt: {
    readonly rebacScenarios: readonly { readonly model: string }[];
    readonly machineSuites: readonly { readonly machine: string }[];
    readonly rowTransitions: readonly unknown[];
    readonly parentMints: readonly unknown[];
    readonly storageVectors?: IrStorageDrtVectors;
  };
}

export interface SchemaTarget {
  readonly outPath: string;
  readonly schemaExportName: string;
  readonly exportIndividual?: boolean;
  readonly extraImports?: readonly string[];
  readonly sourcePath?: string;
}

export interface OperationTarget {
  readonly outPath: string;
  readonly exportName: string;
  readonly nameTypeExport?: string;
  readonly readPolicyId?: string;
  readonly fieldLabels?: Readonly<Record<string, string>>;
}

export interface AccessMatrixConfig {
  readonly kindTypeName: string;
  readonly policyInterfaceName: string;
  readonly policiesConstName: string;
  readonly normalizeFnName: string;
  readonly getterFnName: string;
  readonly defaultKind: string;
  readonly kinds: readonly string[];
  readonly policies: readonly Readonly<Record<string, string | boolean>>[];
}
