import type { Request, RequestHandler, Response } from "express";
import type { components, operations } from "./openapi.ts";

export type Schemas = components["schemas"];

type OperationId = keyof operations;
type Operation<Id extends OperationId> = operations[Id];
type SuccessStatus = 200 | 201 | 202 | 204;

type OrWhenNever<T, Fallback> = [T] extends [never] ? Fallback : T;

type JsonBody<T> = T extends { content: { "application/json": infer Body } } ? Body : undefined;

type SuccessBody<Id extends OperationId> = {
  [Status in keyof Operation<Id>["responses"]]: Status extends SuccessStatus
    ? JsonBody<Operation<Id>["responses"][Status]>
    : never;
}[keyof Operation<Id>["responses"]];

type PathParameters<Id extends OperationId> = OrWhenNever<
  NonNullable<Operation<Id>["parameters"]["path"]>,
  Record<string, never>
>;

type QueryParameters<Id extends OperationId> = OrWhenNever<
  NonNullable<Operation<Id>["parameters"]["query"]>,
  Record<string, never>
>;

type RequestBody<Id extends OperationId> = OrWhenNever<
  JsonBody<NonNullable<Operation<Id>["requestBody"]>>,
  undefined
>;

export type ApiRequest<Id extends OperationId> = Request<
  PathParameters<Id>,
  SuccessBody<Id>,
  RequestBody<Id>,
  QueryParameters<Id>
>;

export type ApiResponse<Id extends OperationId> = Response<SuccessBody<Id>>;

export type ApiHandler<Id extends OperationId> = RequestHandler<
  PathParameters<Id>,
  SuccessBody<Id>,
  RequestBody<Id>,
  QueryParameters<Id>
>;
