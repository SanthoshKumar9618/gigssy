/**
 * Type helpers over the generated OpenAPI types (schema.d.ts, F0 step 0).
 *
 * They let `api.get("/v1/jobs/{job_id}", { path: { job_id } })` know, at compile time, which
 * paths exist for which method, which path/query params and body they take, and what the
 * success response looks like. Rename a field in the backend, re-run `npm run gen:api`, and
 * every screen using it stops compiling.
 */
import type { components, paths } from "./schema";

export type Schemas = components["schemas"];
export type Method = "get" | "post" | "put" | "patch" | "delete";

/** Paths that support method M (absent methods are typed `?: never` by openapi-typescript). */
export type PathsWith<M extends Method> = {
  [P in keyof paths]: [NonNullable<paths[P][M]>] extends [never] ? never : P;
}[keyof paths];

export type Operation<P extends keyof paths, M extends Method> = NonNullable<paths[P][M]>;

type JsonOf<R> = R extends { content: { "application/json": infer B } } ? B : void;

/** The JSON of the first 2xx response, or void for 204. */
export type SuccessOf<O> = O extends { responses: infer R }
  ? 200 extends keyof R
    ? JsonOf<R[200]>
    : 201 extends keyof R
      ? JsonOf<R[201]>
      : 202 extends keyof R
        ? JsonOf<R[202]>
        : void
  : never;

type RequestBodyOf<O> = O extends { requestBody?: infer RB } ? NonNullable<RB> : never;

/** never = no body allowed; B = required; B | undefined = optional body. */
export type BodyOf<O> = [RequestBodyOf<O>] extends [never]
  ? never
  : RequestBodyOf<O> extends { content: { "application/json": infer B } }
    ? O extends { requestBody: unknown }
      ? B
      : B | undefined
    : never;

type PathParamsOf<O> = O extends { parameters: { path: infer PP } }
  ? [PP] extends [never | undefined]
    ? never
    : PP
  : never;
type QueryOf<O> = O extends { parameters: { query?: infer Q } }
  ? [Q] extends [never | undefined]
    ? never
    : Q
  : never;

/** Only the keys an operation actually has are allowed (and path params are required). */
export type RequestOptions<O> = ([PathParamsOf<O>] extends [never]
  ? { path?: never }
  : { path: PathParamsOf<O> }) &
  ([QueryOf<O>] extends [never] ? { query?: never } : { query?: QueryOf<O> }) &
  ([BodyOf<O>] extends [never] ? { body?: never } : { body: BodyOf<O> }) & {
    /** Reuse the same key when the user retries the same action (payments, apply). */
    idempotencyKey?: string;
    /** Calls that work without login (OTP, refresh). */
    anonymous?: boolean;
    signal?: AbortSignal;
  };

export type Response<P extends keyof paths, M extends Method> = SuccessOf<Operation<P, M>>;
