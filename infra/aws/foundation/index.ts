import * as pulumi from "@pulumi/pulumi";
import * as aws from "@pulumi/aws";

const config = new pulumi.Config();
const managementId = config.require("managementAccountId");
if (
  !/^\d{12}$/.test(managementId) ||
  aws.config.allowedAccountIds?.length !== 1 ||
  aws.config.allowedAccountIds[0] !== managementId
) {
  throw new Error(
    "Set aws:allowedAccountIds to exactly the managementAccountId before running this project",
  );
}
if (!aws.config.profile || aws.config.region !== "us-east-1") {
  throw new Error(
    "Select an explicit AWS profile and us-east-1 for the foundation project",
  );
}
const instanceArn = config.require("ssoInstanceArn");
const ownerUserId = config.require("ownerUserId");
const permissionSetArn = config.require("ownerPermissionSetArn");

const production = new aws.organizations.Account(
  "production",
  {
    name: "jack-production",
    email: config.requireSecret("productionEmail"),
    closeOnDeletion: false,
    tags: {
      Project: "foundation",
      Environment: "production",
      ManagedBy: "pulumi",
    },
  },
  { protect: true },
);
const sandbox = new aws.organizations.Account(
  "sandbox",
  {
    name: "jack-sandbox",
    email: config.requireSecret("sandboxEmail"),
    closeOnDeletion: false,
    tags: {
      Project: "foundation",
      Environment: "sandbox",
      ManagedBy: "pulumi",
    },
  },
  { protect: true },
);

const permission = new aws.ssoadmin.PermissionSet(
  "owner",
  {
    instanceArn,
    name: "JackAdministratorAccess",
    sessionDuration: "PT12H",
  },
  { protect: true, import: `${permissionSetArn},${instanceArn}` },
);
const policy = new aws.ssoadmin.ManagedPolicyAttachment(
  "owner-administrator",
  {
    instanceArn,
    permissionSetArn: permission.arn,
    managedPolicyArn: "arn:aws:iam::aws:policy/AdministratorAccess",
  },
  {
    protect: true,
    import: `arn:aws:iam::aws:policy/AdministratorAccess,${permissionSetArn},${instanceArn}`,
  },
);
const ownerAssignments = (
  [
    ["management", pulumi.output(managementId)],
    ["production", production.id],
    ["sandbox", sandbox.id],
  ] as const
).map(
  ([name, accountId]) =>
    new aws.ssoadmin.AccountAssignment(
      `owner-${name}`,
      {
        instanceArn,
        permissionSetArn: permission.arn,
        principalId: ownerUserId,
        principalType: "USER",
        targetId: accountId,
        targetType: "AWS_ACCOUNT",
      },
      {
        protect: true,
        dependsOn: [policy],
        import:
          name === "management"
            ? `${ownerUserId},USER,${managementId},AWS_ACCOUNT,${permissionSetArn},${instanceArn}`
            : undefined,
      },
    ),
);
void ownerAssignments;

// OIDC Identity Provider trusting https://auth.harrhy.xyz — lets Orbs assume
// short-lived scoped IAM roles via sts:AssumeRoleWithWebIdentity (zero static AWS keys).
const authOidcProvider = new aws.iam.OpenIdConnectProvider(
  "auth-harrhy-xyz-oidc",
  {
    url: "https://auth.harrhy.xyz",
    clientIdLists: ["sts.amazonaws.com"],
    // Max 5 thumbprints per AWS IAM OIDC provider. Pin Let's Encrypt ISRG roots
    // alongside the cross-signed intermediates so routine 60-day cert renewals
    // never break sts:AssumeRoleWithWebIdentity.
    thumbprintLists: [
      // ISRG Root X2 cross-signed by ISRG Root X1 (top of current LE chain)
      "3c34e356c7fc17f5acf04824bc587c6c623951a2",
      // ISRG Root X1 (self-signed root)
      "cabd2a79a1076a31f21d253635cb039d4329a5e8",
      // ISRG Root X2 (self-signed root)
      "bdb1b93cd5978d45c6261455f8db95c75ad153af",
      // Let's Encrypt Root YE (cross-signed by ISRG Root X2)
      "f37620fc4b1cddd2a3d74b1d5e8db42e244ca006",
    ],
    tags: {
      Project: "foundation",
      Environment: "management",
      ManagedBy: "pulumi",
    },
  },
);

// Least-privilege read-only IAM Role for AwsOrb (CloudWatch AWS/Billing free tier only).
// Uses ListMetrics + GetMetricStatistics (1M free/mo); never GetMetricData or Cost Explorer.
const awsOrbRole = new aws.iam.Role("aws-orb-billing-role", {
  name: "jack-aws-orb",
  maxSessionDuration: 3600,
  assumeRolePolicy: authOidcProvider.arn.apply((providerArn) =>
    JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Federated: providerArn },
          Action: "sts:AssumeRoleWithWebIdentity",
          Condition: {
            StringEquals: {
              "auth.harrhy.xyz:aud": "sts.amazonaws.com",
              "auth.harrhy.xyz:sub": "orb:aws",
            },
          },
        },
      ],
    }),
  ),
  tags: {
    Project: "foundation",
    Environment: "management",
    ManagedBy: "pulumi",
  },
});

const awsOrbPolicy = new aws.iam.RolePolicy("aws-orb-billing-policy", {
  role: awsOrbRole.name,
  policy: JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "ReadCloudWatchBillingMetricsOnly",
        Effect: "Allow",
        Action: ["cloudwatch:ListMetrics", "cloudwatch:GetMetricStatistics"],
        Resource: "*",
        Condition: {
          StringEquals: {
            "aws:RequestedRegion": "us-east-1",
          },
        },
      },
    ],
  }),
});
void awsOrbPolicy;

// Belt-and-suspenders free native AWS Budget (first 2 budgets are $0/mo).
const monthlyBudget = new aws.budgets.Budget("monthly-spend-budget", {
  name: "jack-monthly-spend-alert",
  budgetType: "COST",
  limitAmount: "10",
  limitUnit: "USD",
  timeUnit: "MONTHLY",
  notifications: [
    {
      comparisonOperator: "GREATER_THAN",
      threshold: 100,
      thresholdType: "PERCENTAGE",
      notificationType: "ACTUAL",
      subscriberEmailAddresses: ["jack@harrhy.xyz"],
    },
    {
      comparisonOperator: "GREATER_THAN",
      threshold: 100,
      thresholdType: "PERCENTAGE",
      notificationType: "FORECASTED",
      subscriberEmailAddresses: ["jack@harrhy.xyz"],
    },
  ],
});
void monthlyBudget;

export const managementAccountId = managementId;
export const productionAccountId = production.id;
export const sandboxAccountId = sandbox.id;
export const awsOidcProviderArn = authOidcProvider.arn;
export const awsOrbRoleArn = awsOrbRole.arn;
