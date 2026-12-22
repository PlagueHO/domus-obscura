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
        let start = offset + relative + ".route(".len();
        let remaining = &source[start..];
        let quote = remaining.find('"');
        let Some(quote) = quote else {
            break;
        };
        let after_quote = &remaining[quote + 1..];
        let Some(end) = after_quote.find('"') else {
            break;
        };
        let path = &after_quote[..end];
        if path.starts_with('/') {
            let next_route = remaining.find(".route(").unwrap_or(remaining.len());
            let segment = &remaining[..next_route];
            for method in ["get", "post", "put", "patch", "delete", "head"] {
                let needle = format!("{method}(");
                if segment.contains(&needle) {
                    routes.insert((method.to_uppercase(), path.to_string()), ());
                }
            }
        }
        offset = start + quote + 1 + end + 1;
    }
    routes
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
    let mut inventory_paths = HashMap::<String, ()>::new();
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
        inventory_paths.insert(route.path.clone(), ());
    }

    for (method, path) in registered.keys() {
        if (path.starts_with("/api/") || path.starts_with("/auth/"))
            && !inventory_paths.contains_key(path)
        {
            return Err(format!(
                "Registered backend route is missing from the inventory: {method} {path}"
            )
            .into());
        }
    }

    Ok(())
}
