import type { operations as Ops } from "./schema.js";

export type { Ops as Operations };
type Op<K extends keyof Ops> = Ops[K];
type Param<K extends keyof Ops, W extends string> = Op<K>["parameters"] extends { [P in W]?: infer X } ? X : never;
type Present<T> = [T] extends [never] ? false : [T] extends [undefined] ? false : true;

type BodyOf<K extends keyof Ops> = Op<K> extends { requestBody?: infer R }
  ? NonNullable<R> extends { content: infer C }
    ? C extends { "application/json": infer J } ? J
    : C extends { "multipart/form-data": unknown } ? FormData
    : never
    : never
  : never;
type BodyRequired<K extends keyof Ops> = Op<K> extends { requestBody: { content: unknown } } ? true : false;

/** Arguments for an operation: `path` and `body` are required when the API requires them. */
export type Params<K extends keyof Ops> = (Present<Param<K, "path">> extends true ? { path: NonNullable<Param<K, "path">> } : { path?: undefined }) &
  (Present<BodyOf<K>> extends true ? (BodyRequired<K> extends true ? { body: BodyOf<K> } : { body?: BodyOf<K> }) : { body?: undefined }) & {
    query?: NonNullable<Param<K, "query">>;
    /** Extra headers, such as `Idempotency-Key`. */
    headers?: Record<string, string>;
    signal?: AbortSignal;
  };

type Ok<R> = R extends { 200: infer X } ? X : R extends { 201: infer X } ? X : R extends { 202: infer X } ? X : R extends { 204: infer X } ? X : never;
/** The JSON a successful call returns (`undefined` for an empty 204). */
export type Data<K extends keyof Ops> = Ok<Op<K>["responses"]> extends { content: { "application/json": infer J } } ? J : undefined;

type NeedsArgs<K extends keyof Ops> = Present<Param<K, "path">> extends true ? true : BodyRequired<K>;
export type Call<K extends keyof Ops> = NeedsArgs<K> extends true
  ? (params: Params<K>) => Promise<Data<K>>
  : (params?: Params<K>) => Promise<Data<K>>;

/** Operations whose response is a `{ data: [...], nextCursor }` page. */
export type ListOperationId = { [K in keyof Ops]: Data<K> extends { data: unknown[]; nextCursor?: unknown } ? K : never }[keyof Ops];
export type Item<K extends keyof Ops> = Data<K> extends { data: (infer I)[] } ? I : never;
