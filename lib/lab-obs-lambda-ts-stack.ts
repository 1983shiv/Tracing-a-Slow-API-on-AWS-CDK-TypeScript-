import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as apigw from "aws-cdk-lib/aws-apigateway"
import * as cw from "aws-cdk-lib/aws-cloudwatch"
import * as ddb from "aws-cdk-lib/aws-dynamodb"
import * as lambda from "aws-cdk-lib/aws-lambda"
import * as logs from "aws-cdk-lib/aws-logs"
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as path from 'path'



export class LabObsLambdaTsStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Create a ddb table
    const table = new ddb.Table(this, "Orders", {
      partitionKey: {name: "orderId", type: ddb.AttributeType.STRING},
      billingMode: ddb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY
    });


    // Create a new lambda func
    const fn = new NodejsFunction(this, "OrdersFn", {
      entry: path.join(__dirname, '../lambda/handler.ts'),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_24_X,
      bundling: { externalModules: [] },   // bundle all dependencies
      timeout: cdk.Duration.seconds(15),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: new logs.LogGroup(this, "Fnlogs", {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY
      }),
      environment: {
        TABLE_NAME: table.tableName,
        SIMULATE_DELAY_SECONDS: '0',
        POWERTOOLS_SERVICE_NAME: 'orders',
        POWERTOOLS_METRICS_NAMESPACE: 'Observabilitylabs'
      },
    });

    // Grant the permission to lambda fn to perform the following action on ddb table
    table.grant(fn, 'dynamodb:GetItem', 'dynamodb:PutItem', "dynamodb:DeleteItem");


    // create a rest api
    const api = new apigw.RestApi(this, "OrdersApi", {
      cloudWatchRole: true,
      deployOptions: {
        stageName: "dev", 
        tracingEnabled: true,
        metricsEnabled: true,
        loggingLevel: apigw.MethodLoggingLevel.INFO,
        throttlingBurstLimit: 10, 
        throttlingRateLimit: 5,
      },
    });

    const orders = api.root.addResource("orders");
    const ordersIntegration = new apigw.LambdaIntegration(fn);

    orders.addMethod("POST", ordersIntegration);
    orders.addResource("{orderId}").addMethod("DELETE", ordersIntegration);

    const period = cdk.Duration.minutes(1);
    const metric = (namespace: string, metricName: string, dimensionsMap: Record<string, string>) => new cw.Metric({ namespace, metricName, dimensionsMap, statistic: 'Sum', period});
    const latency = api.metricLatency({ statistic: 'p95', period});

    const dashboard = new cw.Dashboard(this, "Dashboard");

    dashboard.addWidgets(
      new cw.GraphWidget({
        title: 'API Latency p95',
        left: [latency, api.metricIntegrationLatency({ statistic: 'p95', period})],
      }),
      new cw.GraphWidget({
        title: "Lambda",
        left: [fn.metricDuration({ statistic: 'p95'})],
        right: [fn.metricErrors(), fn.metricThrottles()]
      }),
    );
    dashboard.addWidgets(
      new cw.GraphWidget({
        title: "DyanamoDB Throttles",
        left: ['ReadThrottleEvents', 'WriteThrottleEvents'].map((name) => metric('AWS/DyanamoDB', name, { TableName: table.tableName})),
      }),
      new cw.GraphWidget({
        title: "Business",
        left: ["OrderCreated", "OrderDeleted", "OrderDeleteFailed"].map((name) => metric('Observabilitylabs', name, { service: 'orders'})),
      }),
    );

    new cw.Alarm(this, 'SlowApi', {
      metric: latency,
      threshold: 3000,
      evaluationPeriods: 1,
      comparisonOperator: cw.ComparisonOperator.GREATER_THAN_THRESHOLD,
    });

    new cdk.CfnOutput(this, 'ApiURL', { value: api.url})
  }
}

