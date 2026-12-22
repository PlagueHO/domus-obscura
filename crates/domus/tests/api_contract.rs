use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
struct ApiRouteInventory {
    routes: Vec<ApiRoute>,
}

#[derive(Debug, Deserialize)]
struct ApiRoute {
    method: String,
    path: String,
    domain: String,
}

fn registered_routes(source: &str) -> HashMap<(String, String), ()> {
    let mut routes = HashMap::<(String, String), ()>::new();
    let mut offset = 0;
    while let Some(relative) = source[offset..].find(".route(") {
        let open = offset + relative + ".route".len();
        let Some(close) = matching_parenthesis(source, open) else {
            break;
        };
        let route = &source[open + 1..close];
        let Some(quote) = route.find('"') else {
            break;
        };
        let Some(end) = route[quote + 1..].find('"') else {
            break;
        };
        let path = &route[quote + 1..quote + 1 + end];
        let arguments = &route[quote + 2 + end..];
        if let Some((_, method_expression)) = arguments.split_once(',') {
            let methods = router_methods(method_expression);
            assert!(
                !methods.is_empty() || !(path.starts_with("/api/") || path.starts_with("/auth/")),
                "Could not extract methods for route {path}"
            );
            for method in methods {
                routes.insert((method, path.to_string()), ());
            }
        }
        offset = close + 1;
    }
    routes
}

fn matching_parenthesis(source: &str, open: usize) -> Option<usize> {
    let mut depth = 0;
    let mut in_string = false;
    let mut escaped = false;
    for (index, byte) in source.bytes().enumerate().skip(open) {
        if in_string {
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                in_string = false;
            }
        } else {
            match byte {
                b'"' => in_string = true,
                b'(' => depth += 1,
                b')' => {
                    depth -= 1;
                    if depth == 0 {
                        return Some(index);
                    }
                }
                _ => {}
            }
        }
    }
    None
}

fn router_methods(expression: &str) -> Vec<String> {
    let mut methods = Vec::new();
    let mut cursor = skip_whitespace(expression, 0);
    let start = cursor;
    while expression
        .as_bytes()
        .get(cursor)
        .is_some_and(|byte| byte.is_ascii_alphanumeric() || *byte == b'_')
    {
        cursor += 1;
    }
    let method = &expression[start..cursor];
    if !is_http_method(method) {
        return methods;
    }
    cursor = skip_whitespace(expression, cursor);
    if expression.as_bytes().get(cursor) != Some(&b'(') {
        return methods;
    }
    let Some(close) = matching_parenthesis(expression, cursor) else {
        return methods;
    };
    methods.push(method.to_uppercase());
    cursor = close + 1;

    loop {
        cursor = skip_whitespace(expression, cursor);
        if expression.as_bytes().get(cursor) != Some(&b'.') {
            break;
        }
        cursor = skip_whitespace(expression, cursor + 1);
        let start = cursor;
        while expression
            .as_bytes()
            .get(cursor)
            .is_some_and(|byte| byte.is_ascii_alphanumeric() || *byte == b'_')
        {
            cursor += 1;
        }
        let chained_method = &expression[start..cursor];
        cursor = skip_whitespace(expression, cursor);
        if expression.as_bytes().get(cursor) != Some(&b'(') {
            break;
        }
        let Some(close) = matching_parenthesis(expression, cursor) else {
            break;
        };
        if is_http_method(chained_method) {
            methods.push(chained_method.to_uppercase());
        } else if chained_method == "merge" {
            methods.extend(router_methods(&expression[cursor + 1..close]));
        }
        cursor = close + 1;
    }
    methods
}

fn is_http_method(method: &str) -> bool {
    matches!(method, "get" | "post" | "put" | "patch" | "delete" | "head")
}

fn skip_whitespace(expression: &str, mut cursor: usize) -> usize {
    while expression
        .as_bytes()
        .get(cursor)
        .is_some_and(u8::is_ascii_whitespace)
    {
        cursor += 1;
    }
    cursor
}

fn missing_registered_route(
    registered: &HashMap<(String, String), ()>,
    inventory: &HashMap<(String, String), String>,
) -> Option<(String, String)> {
    registered
        .keys()
        .find(|key| {
            let (_, path) = key;
            (path.starts_with("/api/") || path.starts_with("/auth/"))
                && !inventory.contains_key(*key)
        })
        .cloned()
}

#[test]
fn route_extraction_stays_within_each_route_and_matches_method_tokens() {
    let routes = registered_routes(
        r#".route("/auth/callback", get(callback))
fn callback() { Error::InvalidInput("bad input") }"#,
    );
    assert!(routes.contains_key(&("GET".into(), "/auth/callback".into())));
    assert!(!routes.contains_key(&("PUT".into(), "/auth/callback".into())));

    let routes = registered_routes(r#".route("/api/jobs", get(jobs).post(create_job))"#);
    assert!(routes.contains_key(&("GET".into(), "/api/jobs".into())));
    assert!(routes.contains_key(&("POST".into(), "/api/jobs".into())));

    let routes = registered_routes(r#".route("/api/jobs", post(handler(put())))"#);
    assert!(!routes.contains_key(&("PUT".into(), "/api/jobs".into())));

    let routes = registered_routes(r#".route("/api/settings", get(read).merge(put(save)))"#);
    assert!(routes.contains_key(&("GET".into(), "/api/settings".into())));
    assert!(routes.contains_key(&("PUT".into(), "/api/settings".into())));
}

#[test]
#[should_panic(expected = "Could not extract methods for route /api/example")]
fn unknown_method_router_does_not_pass_silently() {
    registered_routes(r#".route("/api/example", custom_router())"#);
}

#[test]
fn reverse_route_check_requires_each_registered_method() {
    let registered = HashMap::from([
        (("GET".into(), "/api/jobs".into()), ()),
        (("POST".into(), "/api/jobs".into()), ()),
    ]);
    let inventory = HashMap::from([(("GET".into(), "/api/jobs".into()), String::new())]);

    assert_eq!(
        missing_registered_route(&registered, &inventory),
        Some(("POST".into(), "/api/jobs".into()))
    );
}

#[test]
fn api_contract_inventory_uses_unique_registered_routes() -> Result<(), Box<dyn std::error::Error>>
{
    let inventory: ApiRouteInventory =
        serde_json::from_slice(include_bytes!("../../../frontend/src/api-routes.json"))?;

    let api = include_str!("../src/infrastructure/api.rs");
    let artist_images = include_str!("../src/infrastructure/api/artist_images.rs");
    let mut registered = HashMap::<(String, String), ()>::new();
    for route in registered_routes(api)
        .into_iter()
        .chain(registered_routes(artist_images))
    {
        registered.insert(route.0, ());
    }

    let mut seen = HashMap::<(String, String), String>::new();
    for route in &inventory.routes {
        if route.method.is_empty() {
            return Err("API route method is empty".into());
        }
        if route.domain.is_empty() {
            return Err(format!("API route {} has no domain", route.path).into());
        }
        if !route.path.starts_with("/api/") && !route.path.starts_with("/auth/") {
            return Err(format!(
                "API route {} is outside an API or authentication boundary",
                route.path
            )
            .into());
        }

        let key = (route.method.clone(), route.path.clone());
        if seen.insert(key.clone(), route.domain.clone()).is_some() {
            return Err(format!("Duplicate API route: {} {}", key.0, key.1).into());
        }
        if !registered.contains_key(&key) {
            return Err(format!(
                "Inventory route is not registered by the backend: {} {}",
                route.method, route.path
            )
            .into());
        }
    }

    if let Some((method, path)) = missing_registered_route(&registered, &seen) {
        return Err(format!(
            "Registered backend route is missing from the inventory: {method} {path}"
        )
        .into());
    }

    Ok(())
}
