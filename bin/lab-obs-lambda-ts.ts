#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { LabObsLambdaTsStack } from '../lib/lab-obs-lambda-ts-stack';

const app = new cdk.App();
new LabObsLambdaTsStack(app, 'LabObsLambdaTsStack', {
    env: {
        account: process.env.CDK_DEFAULT_ACCOUNT,
        region: process.env.CDK_DEFAULT_REGION,
    },
});
