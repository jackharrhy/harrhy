import * as pulumi from "@pulumi/pulumi";
import * as aws from "@pulumi/aws";

const config = new pulumi.Config();
const expectedAccountId = config.require("accountId");
if (expectedAccountId === "047260868862") {
  throw new Error(
    "The production project targets the production member account, not the management account",
  );
}
if (
  !/^\d{12}$/.test(expectedAccountId) ||
  aws.config.allowedAccountIds?.length !== 1 ||
  aws.config.allowedAccountIds[0] !== expectedAccountId
) {
  throw new Error(
    "Set aws:allowedAccountIds to exactly the production accountId before running this project",
  );
}
if (!aws.config.profile || aws.config.region !== "us-east-1") {
  throw new Error("Select an explicit production AWS profile and us-east-1");
}

const commonTags = {
  Project: "jack-production",
  Environment: "production",
  ManagedBy: "pulumi",
};

const helloRole = new aws.iam.Role("hello-world-role", {
  name: "jack-hello-world-lambda-role",
  assumeRolePolicy: JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Service: "lambda.amazonaws.com" },
        Action: "sts:AssumeRole",
      },
    ],
  }),
  tags: commonTags,
});

const helloRoleLogs = new aws.iam.RolePolicyAttachment("hello-world-logs", {
  role: helloRole.name,
  policyArn: "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
});

const helloLogGroup = new aws.cloudwatch.LogGroup("hello-world-log-group", {
  name: "/aws/lambda/jack-hello-world",
  retentionInDays: 14,
  tags: commonTags,
});

const helloFn = new aws.lambda.Function(
  "hello-world",
  {
    name: "jack-hello-world",
    runtime: aws.lambda.Runtime.NodeJS22dX,
    handler: "index.handler",
    role: helloRole.arn,
    architectures: ["arm64"],
    memorySize: 128,
    timeout: 5,
    code: new pulumi.asset.AssetArchive({
      "index.mjs": new pulumi.asset.StringAsset(
        `export const handler = async () => ({\n  ok: true,\n  message: "hello world from jack-production",\n  timestamp: new Date().toISOString(),\n});\n`,
      ),
    }),
    tags: commonTags,
  },
  { dependsOn: [helloRoleLogs, helloLogGroup] },
);

export const productionAccountId = expectedAccountId;
export const helloWorldFunctionName = helloFn.name;
export const helloWorldFunctionArn = helloFn.arn;
