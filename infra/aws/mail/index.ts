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

const DOMAIN = "aws.harrhy.xyz";
const commonTags = {
  Project: "jack-production",
  Environment: "production",
  ManagedBy: "pulumi",
};

// Free ACM certificate for aws.harrhy.xyz (validated via CNAME in infra/cloudflare/dns.tf)
const cert = new aws.acm.Certificate("aws-harrhy-xyz-cert", {
  domainName: DOMAIN,
  validationMethod: "DNS",
  tags: commonTags,
});

const certValidation = new aws.acm.CertificateValidation(
  "aws-harrhy-xyz-cert-validated",
  {
    certificateArn: cert.arn,
  },
);

// Minimal Hello World Lambda canary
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
      "index.mjs": new pulumi.asset.FileAsset("./handler.mjs"),
      "bezos.png": new pulumi.asset.FileAsset("./bezos.png"),
    }),
    tags: commonTags,
  },
  { dependsOn: [helloRoleLogs, helloLogGroup] },
);

// Pure-AWS HTTP API Gateway v2 + custom domain aws.harrhy.xyz
const httpApi = new aws.apigatewayv2.Api("hello-world-api", {
  name: "jack-hello-world-api",
  protocolType: "HTTP",
  disableExecuteApiEndpoint: true,
  tags: commonTags,
});

const apiIntegration = new aws.apigatewayv2.Integration(
  "hello-world-integration",
  {
    apiId: httpApi.id,
    integrationType: "AWS_PROXY",
    integrationUri: helloFn.invokeArn,
    payloadFormatVersion: "2.0",
  },
);

const apiRoute = new aws.apigatewayv2.Route("hello-world-route", {
  apiId: httpApi.id,
  routeKey: "$default",
  target: pulumi.interpolate`integrations/${apiIntegration.id}`,
});

const apiStage = new aws.apigatewayv2.Stage(
  "hello-world-stage",
  {
    apiId: httpApi.id,
    name: "$default",
    autoDeploy: true,
    defaultRouteSettings: {
      throttlingRateLimit: 5,
      throttlingBurstLimit: 10,
    },
    tags: commonTags,
  },
  { dependsOn: [apiRoute] },
);

const apiPermission = new aws.lambda.Permission("hello-world-api-permission", {
  action: "lambda:InvokeFunction",
  function: helloFn.name,
  principal: "apigateway.amazonaws.com",
  sourceArn: pulumi.interpolate`${httpApi.executionArn}/*/*`,
});
void apiPermission;

const customDomain = new aws.apigatewayv2.DomainName("aws-harrhy-xyz-domain", {
  domainName: DOMAIN,
  domainNameConfiguration: {
    certificateArn: certValidation.certificateArn,
    endpointType: "REGIONAL",
    securityPolicy: "TLS_1_2",
  },
  tags: commonTags,
});

const apiMapping = new aws.apigatewayv2.ApiMapping("aws-harrhy-xyz-mapping", {
  apiId: httpApi.id,
  domainName: customDomain.id,
  stage: apiStage.id,
});
void apiMapping;

export const productionAccountId = expectedAccountId;
export const acmValidationRecord = cert.domainValidationOptions[0];
export const apiGatewayTargetDomain =
  customDomain.domainNameConfiguration.targetDomainName;
export const helloWorldFunctionName = helloFn.name;
export const helloWorldUrl = `https://${DOMAIN}`;
