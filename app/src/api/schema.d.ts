/**
 * Placeholder OpenAPI TypeScript contract.
 * Regenerated in CI via: npx openapi-typescript ../openapi.json -o src/api/schema.d.ts
 */
export interface paths {
  "/healthz": {
    get: {
      responses: {
        200: { content: { "application/json": { status: string; env: string } } };
      };
    };
  };
  "/v1/meta": {
    get: {
      responses: {
        200: {
          content: {
            "application/json": {
              min_app_version: string;
              cities: Array<{ code: string; name: string; is_live: boolean }>;
              categories: Array<{
                code: string;
                name: string;
                requires_police_check: boolean;
                unlock_paise: number;
              }>;
            };
          };
        };
      };
    };
  };
}
