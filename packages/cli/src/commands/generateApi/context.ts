import { AsyncLocalStorage } from 'node:async_hooks';
import type SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPIV2, OpenAPIV3 } from 'openapi-types';
import type { SharedTypesRegistry } from './sharedTypes';

export type ParsedDocument = OpenAPIV2.Document | OpenAPIV3.Document;

export interface SwaggerParseState {
  parsed: ParsedDocument;
  parser: SwaggerParser;
  /** Original remote document, serialized before bundling or normalization. */
  remoteSwaggerSnapshot?: string;
  /** Self-contained input when external references were resolved. */
  remoteBundleSnapshot?: string;
  sharedTypesRegistry?: SharedTypesRegistry;
}

export const asyncLocalStorage = new AsyncLocalStorage<SwaggerParseState>();
