import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand,
} from '@aws-sdk/lib-dynamodb';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics, MetricUnit } from '@aws-lambda-powertools/metrics';
import { Tracer } from '@aws-lambda-powertools/tracer';

const logger = new Logger();
const metrics = new Metrics();
const tracer = new Tracer();
const db = DynamoDBDocumentClient.from(tracer.captureAWSv3Client(new DynamoDBClient({})));
const TableName = process.env.TABLE_NAME!;

async function deleteValidationProcess(orderId: string): Promise<boolean> {
  const parent = tracer.getSegment()!;
  const subsegment = parent.addNewSubsegment('## delete_validation_process');
  tracer.setSegment(subsegment);
  const start = Date.now();
  try {
    tracer.putAnnotation('orderId', orderId);
    // Simulated slow dependency or inefficient code
    await sleep(Number(process.env.SIMULATE_DELAY_SECONDS ?? '5') * 1000);
    const { Item } = await db.send(new GetCommand({ TableName, Key: { orderId } }));
    logger.info('validation finished', { orderId, duration_ms: Date.now() - start });
    return Item !== undefined;
  } catch (error) {
    tracer.addErrorAsMetadata(error as Error);
    throw error;
  } finally {
    subsegment.close();
    tracer.setSegment(parent);
  }
}

const reply = (statusCode: number, body: object): APIGatewayProxyResult => ({
  statusCode,
  body: JSON.stringify(body),
});

export const handler = async (
  event: APIGatewayProxyEvent,
  context: Context,
): Promise<APIGatewayProxyResult> => {
  logger.addContext(context);
  try {
    if (event.httpMethod === 'POST') {
      const orderId = randomUUID();
      await db.send(new PutCommand({ TableName, Item: { orderId } }));
      metrics.addMetric('OrdersCreated', MetricUnit.Count, 1);
      return reply(201, { orderId });
    }

    const orderId = event.pathParameters!.orderId!;
    if (!(await deleteValidationProcess(orderId))) {
      logger.warn('order not found', { orderId });
      metrics.addMetric('OrderDeleteFailed', MetricUnit.Count, 1);
      return reply(404, { message: 'Order not found' });
    }

    await db.send(new DeleteCommand({ TableName, Key: { orderId } }));
    metrics.addMetric('OrdersDeleted', MetricUnit.Count, 1);
    return reply(200, { deleted: orderId });
  } finally {
    metrics.publishStoredMetrics();
  }
};