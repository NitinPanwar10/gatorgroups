import type { TestProject } from 'vitest/node';
import { MongoMemoryServer } from 'mongodb-memory-server';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

/**
 * Starts one throwaway MongoDB for the whole test run.
 * - TEST_MONGO_URL set: use that database instead (e.g. the CI service container).
 * - SKIP_DB=1: start nothing (for running the pure unit tests only).
 */
export default async function setup(project: TestProject) {
  if (process.env.SKIP_DB === '1') {
    project.provide('mongoUri', '');
    return;
  }
  if (process.env.TEST_MONGO_URL) {
    project.provide('mongoUri', process.env.TEST_MONGO_URL);
    return;
  }
  const mongo = await MongoMemoryServer.create();
  project.provide('mongoUri', mongo.getUri());
  return async () => {
    await mongo.stop();
  };
}
