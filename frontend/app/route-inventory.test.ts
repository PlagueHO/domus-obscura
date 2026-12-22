import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript/unstable/ast";
import { API, TypeFlags, type Checker } from "typescript/unstable/sync";
import { describe, expect, it } from "vitest";
import { request } from "./api";

type Route = { method: string; path: string };
const parameter = "{parameter}";

function registered(routes: Route[], method: string, path: string): boolean {
  const normalize = (value: string) => value.split("?")[0]!.replace(/\{[^/{}]+\}/g, parameter);
  return routes.some(
    (route) => route.method === method && normalize(route.path) === normalize(path),
  );
}

function effectiveMethods(options: ts.Expression | undefined, checker: Checker): string[] {
  if (!options) return ["GET"];
  if (!ts.isObjectLiteralExpression(options)) throw new Error("Unresolved request options");
  let method: string | undefined;
  let canHaveBody = false;
  let canOmitBody = true;
  for (const property of options.properties) {
    if (ts.isSpreadAssignment(property) || !property.name) {
      throw new Error("Unresolved request options");
    }
    const name = property.name.getText().replace(/^["']|["']$/g, "");
    if (name === "method") {
      if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.initializer)) {
        throw new Error("Unresolved request method");
      }
      method = property.initializer.text;
    }
    if (name === "body" || name === "file") {
      const value = ts.isPropertyAssignment(property) ? property.initializer : property.name;
      const type = checker.getTypeAtLocation(value);
      if (!type) throw new Error("Unresolved request body");
      const types = type.isUnionType() ? type.getTypes() : [type];
      const missing = TypeFlags.Undefined | TypeFlags.Void;
      const unknown = TypeFlags.Any | TypeFlags.Unknown;
      canHaveBody ||= types.some((item) => !(item.flags & missing));
      canOmitBody &&= types.some((item) => Boolean(item.flags & (missing | unknown)));
    }
  }
  if (method) return [method];
  return [...(canOmitBody ? ["GET"] : []), ...(canHaveBody ? ["POST"] : [])];
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.") ? [path] : [];
  });
}

function checkRoutes(files: string[], routes: Route[], localFiles: string[] = []): string[] {
  const api = new API();
  const config = join(dirname(fileURLToPath(import.meta.url)), "../tsconfig.json");
  const snapshot = api.updateSnapshot({ openProjects: [config] });
  const project = snapshot.getProject(config);
  if (!project) throw new Error("Cannot load frontend TypeScript project");
  const checker = project.checker;
  const sources = [...files, ...localFiles].map((file) => project.program.getSourceFile(file)!);
  const localSources = new Set(localFiles.map((file) => project.program.getSourceFile(file)!));
  const errors: string[] = [];

  function values(expression: ts.Expression, seen = new Set<ts.Node>()): string[] {
    if (seen.has(expression)) throw new Error(`Cyclic path: ${expression.getText()}`);
    const next = new Set(seen).add(expression);
    if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      return [expression.text];
    }
    if (ts.isParenthesizedExpression(expression)) return values(expression.expression, next);
    if (ts.isConditionalExpression(expression)) {
      return [...values(expression.whenTrue, next), ...values(expression.whenFalse, next)];
    }
    if (ts.isTemplateExpression(expression)) {
      let result = [expression.head.text];
      for (const span of expression.templateSpans) {
        if (result.every((part) => part.includes("?"))) break;
        const parts = values(span.expression, next);
        result = result.flatMap((part) => parts.map((value) => part + value + span.literal.text));
      }
      return result;
    }
    const type = checker.getTypeAtLocation(expression);
    const types = type?.isUnionType() ? type.getTypes() : type ? [type] : [];
    if (types.length && types.every((item) => item.isStringLiteralType())) {
      return types.map((item) => {
        if (!item.isStringLiteralType()) throw new Error("Unresolved string type");
        return item.value;
      });
    }
    if (ts.isIdentifier(expression)) {
      const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration?.resolve();
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
        return values(declaration.initializer, next);
      }
      if (expression.text === "base" && declaration && ts.isBindingElement(declaration)) {
        let parent: ts.Node | undefined = declaration;
        while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
        if (parent && ts.isFunctionDeclaration(parent) && parent.name) {
          const component = parent.name.text;
          const found: string[] = [];
          for (const source of sources) {
            const visit = (node: ts.Node) => {
              if (
                (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
                node.tagName.getText() === component
              ) {
                const prop = node.attributes.properties.find(
                  (item) => ts.isJsxAttribute(item) && item.name.getText() === expression.text,
                );
                if (
                  !prop ||
                  !ts.isJsxAttribute(prop) ||
                  !prop.initializer ||
                  !ts.isJsxExpression(prop.initializer) ||
                  !prop.initializer.expression
                ) {
                  throw new Error(`Unresolved ${component}.${expression.text}`);
                }
                found.push(...values(prop.initializer.expression, next));
              }
              node.forEachChild(visit);
            };
            visit(source);
          }
          if (found.length) return found;
        }
      }
    }
    if (
      ts.isPropertyAccessExpression(expression) &&
      expression.name.text === "path" &&
      ts.isIdentifier(expression.expression)
    ) {
      const declaration = checker
        .getSymbolAtLocation(expression.expression)
        ?.valueDeclaration?.resolve();
      const initializer =
        declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
      const functionDeclaration =
        initializer && ts.isCallExpression(initializer) && ts.isIdentifier(initializer.expression)
          ? checker.getSymbolAtLocation(initializer.expression)?.valueDeclaration?.resolve()
          : undefined;
      if (functionDeclaration && ts.isFunctionDeclaration(functionDeclaration)) {
        const found: string[] = [];
        const visit = (node: ts.Node) => {
          if (ts.isPropertyAssignment(node) && node.name.getText() === "path") {
            found.push(...values(node.initializer, next));
          }
          node.forEachChild(visit);
        };
        functionDeclaration.forEachChild(visit);
        if (found.length) return found;
      }
    }
    // Unknown values may represent one parameter, never a static route segment.
    return [parameter];
  }

  function validate(node: ts.Node, method: string, paths: string[]) {
    for (const path of paths) {
      if (!registered(routes, method, path)) {
        const source = node.getSourceFile();
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        errors.push(`${source.fileName}:${line}: ${method} ${path}`);
      }
    }
  }

  try {
    for (const source of sources) {
      const visit = (node: ts.Node) => {
        try {
          if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            (node.expression.text === "request" || node.expression.text === "performRequest") &&
            !(
              source.fileName.endsWith("api.ts") &&
              node.expression.text === "performRequest" &&
              node.arguments.length === 2 &&
              ts.isIdentifier(node.arguments[0]!) &&
              node.arguments[0].text === "path" &&
              ts.isIdentifier(node.arguments[1]!) &&
              node.arguments[1].text === "options"
            )
          ) {
            const path = node.arguments[0];
            if (!path) throw new Error("Missing request path");
            const paths = values(path);
            if (localSources.has(source)) {
              const apiPaths = paths.filter((value) => !value.startsWith("/local/"));
              if (apiPaths.length) {
                const method = node.arguments[1];
                if (method && !ts.isStringLiteral(method)) {
                  throw new Error("Unresolved local-test request method");
                }
                validate(node, method?.text ?? "GET", apiPaths);
              }
            } else {
              for (const method of effectiveMethods(node.arguments[1], checker)) {
                validate(node, method, paths);
              }
            }
          }
          if (
            ts.isJsxAttribute(node) &&
            (node.name.getText() === "src" || node.name.getText() === "href")
          ) {
            const initializer = node.initializer;
            const expression =
              initializer && ts.isJsxExpression(initializer) ? initializer.expression : initializer;
            if (expression && ts.isExpression(expression)) {
              const text = expression.getText();
              if (text.includes("/api/") || text.includes("/auth/") || text.includes("${base}")) {
                validate(node, "GET", values(expression));
              }
            }
          }
        } catch (error) {
          const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          errors.push(`${source.fileName}:${line}: ${String(error)}`);
        }
        node.forEachChild(visit);
      };
      visit(source);
    }
    return errors;
  } finally {
    snapshot.dispose();
    api.close();
  }
}

describe("frontend route inventory", () => {
  it("checks complete paths and methods, including authentication and parameters", () => {
    const routes = [
      { method: "GET", path: "/api/discovery/artists/{id}" },
      { method: "POST", path: "/auth/logout" },
    ];
    expect(registered(routes, "GET", `/api/discovery/artists/${parameter}?page=1`)).toBe(true);
    expect(registered(routes, "GET", "/api/discovery/not-a-real-endpoint")).toBe(false);
    expect(registered(routes, "POST", `/api/discovery/artists/${parameter}`)).toBe(false);
    expect(registered(routes, "GET", "/auth/logout")).toBe(false);
    expect(registered(routes, "POST", "/auth/logout")).toBe(true);
    expect(registered(routes, "GET", `/api/discovery/${parameter}`)).toBe(false);
  });

  it("reports invalid calls instead of accepting their domain", () => {
    const fixture = (id: number, unknownPath: string) => {
      void request(`/api/discovery/artists/${id}?page=1`);
      void request("/api/discovery/not-a-real-endpoint");
      void request("/api/discovery/artists", { body: {} });
      void request("/api/discovery/artists", { body: undefined });
      void request(`/api/discovery/${unknownPath}`);
      void request("/auth/logout", { method: "PUT" });
      void request("/auth/logout");
      void request(unknownPath);
    };
    void fixture;
    const errors = checkRoutes(
      [fileURLToPath(import.meta.url)],
      [
        { method: "GET", path: "/api/discovery/artists/{id}" },
        { method: "GET", path: "/api/discovery/artists" },
        { method: "POST", path: "/auth/logout" },
      ],
    );
    expect(errors.map((error) => error.slice(error.indexOf(": ", 2) + 2))).toEqual([
      "GET /api/discovery/not-a-real-endpoint",
      "POST /api/discovery/artists",
      `GET /api/discovery/${parameter}`,
      "PUT /auth/logout",
      "GET /auth/logout",
      `GET ${parameter}`,
    ]);
  }, 60000);

  it("checks every connected frontend route", () => {
    const directory = dirname(fileURLToPath(import.meta.url));
    const inventory = JSON.parse(
      readFileSync(join(directory, "../src/api-routes.json"), "utf8"),
    ) as {
      routes: Route[];
    };
    expect(
      checkRoutes(
        sourceFiles(directory),
        inventory.routes,
        sourceFiles(join(directory, "../local-test/src")),
      ),
    ).toEqual([]);
  }, 60000);
});
