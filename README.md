# Tracing a Slow API on AWS (CDK + TypeScript)

A hands-on lab that answers a common question: **"How would you debug a slow API in production?"**

It deploys a small serverless API with a deliberately slow code block, then finds it using **metrics, traces and logs**.

```
Client → API Gateway (REST) → Lambda (Node.js 24) → DynamoDB
                     │              │
                     └── X-Ray + CloudWatch ──┘
```

> The bottleneck is **simulated** with a `sleep` inside `delete_validation_process`, controlled by `SIMULATE_DELAY_SECONDS`.

## What you will learn

| Signal | Question it answers | Where to look |
| --- | --- | --- |
| Metrics | **What** is happening? | CloudWatch dashboard and alarm |
| Traces | **Where** is it happening? | X-Ray trace timeline |
| Logs | **Why** is it happening? | CloudWatch Logs Insights |

## Results: 5-second vs 1-second delay

| `SIMULATE_DELAY_SECONDS` | `DELETE` response time | Alarm (p95 > 3000 ms) |
| --- | --- | --- |
| `5` | 5.18 – 5.33 s (average 5.22 s, 10 requests) | Expected: `ALARM` |
| `1` | _Add your measured value_ (expect about 1.2 s) | Expected: `OK` |

Timings include network time from the test machine, so yours will differ.

## Project structure

```
├── bin/                  # CDK app entry point
├── lib/                  # Stack: API, Lambda, DynamoDB, dashboard, alarm
├── lambda/handler.ts     # Function code with tracing, logs and metrics
├── docs/images/          # Screenshots
└── test.sh               # Traffic generator
```

## Prerequisites

- An AWS account (use a non-production one) with credentials configured: `aws configure`
- Node.js 24 or later
- AWS CDK CLI: `npm install -g aws-cdk`
- `curl` and a Bash shell (Git Bash works on Windows)

## Check your AWS profile first

```bash
aws --version                  # is the AWS CLI installed?
aws configure list-profiles    # which profiles exist?
aws sts get-caller-identity    # which account will you use?
aws configure get region       # which Region?
```

If `get-caller-identity` shows your account and a Region is printed, you're ready.

**No profile yet?** Create one, then select it for this terminal:

```bash
aws configure --profile lab    # access key, secret key, Region (e.g. ap-south-1), output json
export AWS_PROFILE=lab         # PowerShell: $env:AWS_PROFILE="lab"
aws sts get-caller-identity    # confirm it works
```

If your organisation uses IAM Identity Center (SSO), run `aws configure sso --profile lab`, then `aws sso login --profile lab`.

With `AWS_PROFILE` set, every `cdk` command below uses that account and Region. Alternatively, add `--profile lab` to each command. Never commit access keys to Git.

## Deploy with CDK (recommended)

### 1. Clone and install

```bash
git clone https://github.com/1983shiv/Tracing-a-Slow-API-on-AWS-CDK-TypeScript-.git
cd Tracing-a-Slow-API-on-AWS-CDK-TypeScript-
npm install
```

### 2. Bootstrap (once per account and Region)

```bash
cdk bootstrap
```

### 3. Deploy with a 5-second delay

```bash
cdk deploy -c delay=5
```

Copy the API URL from the outputs.

### 4. Send traffic

```bash
export API_URL="https://<api-id>.execute-api.<region>.amazonaws.com/dev"
bash test.sh
```

`test.sh`:

```bash
#!/usr/bin/env bash
API="${API_URL:?Set API_URL first}"
API="${API%/}"

for i in 1 2 3 4 5 6 7 8 9 10; do
  ID=$(curl -s -X POST "$API/orders" | node -pe "JSON.parse(require('fs').readFileSync(0)).orderId")
  curl -s -o /dev/null -w "DELETE %{http_code} in %{time_total}s\n" -X DELETE "$API/orders/$ID"
done

# One failed business request
curl -i -X DELETE "$API/orders/does-not-exist"
```

Expected: ten `DELETE 200` responses, then one `404 Order not found`.

## Investigate

Wait a few minutes for data to appear.

### 1. Metrics: what is slow?

Open **CloudWatch → Dashboards**. API latency and Lambda duration are high, while errors stay at zero.

**Dashboard: 5-second delay**

![Dashboard: 5-second delay](docs/images/aws-cw-dashboard-delay-5s-1.png)


**Metrics Insights: 5-second delay**

![Metrics Insights, 5-second delay](docs/images/aws-metrics-insight-delay-5s-1s.png)

### 2. Traces: where is the time going?

Open **CloudWatch → Traces** and select a slow `DELETE` request. The `## delete_validation_process` subsegment takes almost all the time.

![X-Ray trace map](docs/images/aws-xray-trace-map.png)
![X-Ray trace with a 5-second delay](docs/images/aws-xray-trace-delay-5s-1.png)

*`delete_validation_process` takes about 5 seconds of the request.*

### 3. Logs: why?

Open **Logs Insights**, select the function's log group and run:

```
fields @timestamp, orderId, duration_ms
| filter message = "validation finished"
| sort @timestamp desc
| limit 20
```

**Logs Insights: 5-second delay**

![Logs Insights: 5-second delay](docs/images/aws-log-insight-delay-5s-1.png)

![Logs Insights: 5-second delay (2)](docs/images/aws-log-insight-delay-5s-2.png)

## Compare with a 1-second delay

![X-Ray trace with a 1-second delay](docs/images/aws-xray-trace-delay-1s-1.png)

*After lowering the delay, the same subsegment takes about 1 second.*

```bash
cdk deploy -c delay=1
bash test.sh
```

Check the same dashboard, trace and query. The subsegment should drop to about 1 second.

**Dashboard: 1-second delay**

![Dashboard: 1-second delay](docs/images/aws-cw-dashboard-delay-1s-1.png)

**Metrics Insights: 1-second delay**

![X-Ray trace with a 1-second delay](docs/images/aws-xray-trace-delay-1s-1.png)

**Logs Insights: 1-second delay**

![Logs Insights: 1-second delay](docs/images/aws-log-insight-delay-1s-1.png)

![Logs Insights: 1-second delay (2)](docs/images/aws-log-insight-delay-1s-2.png)

## Alternative: deploy with the AWS console

Use one Region throughout.

1. **Build the zip:**

   ```bash
   npm install
   npx esbuild lambda/handler.ts --bundle --platform=node --target=node24 --outfile=dist/index.js
   ```

   Zip `dist/index.js` so that `index.js` is at the root of the zip.
2. **DynamoDB:** create a table `lab-orders` with partition key `orderId` (String).
3. **Lambda:** create a Node.js 24 (x86_64) function, upload the zip and keep the handler as `index.handler`. Set the **timeout to 15 seconds**.
4. **Environment variables:** `TABLE_NAME=lab-orders`, `SIMULATE_DELAY_SECONDS=5`, `POWERTOOLS_SERVICE_NAME=orders`, `POWERTOOLS_METRICS_NAMESPACE=ObservabilityLabTs`.
5. **Permissions:** allow `dynamodb:GetItem`, `PutItem` and `DeleteItem` on that table.
6. **Tracing:** enable Lambda active tracing.
7. **API Gateway:** create a REST API with `POST /orders` and `DELETE /orders/{orderId}`, using Lambda proxy integration. Deploy to stage `dev` and enable X-Ray tracing and detailed metrics. Set throttling to rate 5, burst 10.
8. **CloudWatch:** create a dashboard for API latency, Lambda duration and errors, and the business metrics. Add an alarm for p95 latency above 3000 ms.

To compare, change `SIMULATE_DELAY_SECONDS` to `1` and run `test.sh` again.

## Problems I hit (and fixed)

| Symptom | Cause | Fix |
| --- | --- | --- |
| `403 Missing Authentication Token` | No matching route on the deployed stage | Check the URL and routes, then redeploy the stage |
| `502` with `Cannot find module '@smithy/...'` | Library left out of the bundle | `bundling: { externalModules: [] }` |
| `502` with `AccessDeniedException` | Missing DynamoDB permission | `table.grant(...)` and redeploy |
| `502` with `Status: timeout` | Lambda timeout equal to the delay | Set the timeout to 15 seconds |

## Notes

- The API has **no authentication**. It is for learning only, so delete it after testing.
- Tracing uses Powertools Tracer, built on the X-Ray SDK, which reaches end of support on 25 February 2027. Use OpenTelemetry for new production work.
- AWS resources can incur charges.

## Clean up

```bash
cdk destroy
```

For the console method, delete the API, function, table, dashboard, alarm, log group and IAM role.