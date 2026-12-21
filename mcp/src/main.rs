use rmcp::{
    ErrorData, ServerHandler, ServiceExt,
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, Implementation, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;

const VERSION: &str = env!("CARGO_PKG_VERSION");
type Reply = Result<CallToolResult, ErrorData>;

#[derive(Deserialize, Serialize)]
struct Body {
    id: String,
    name: String,
    kind: String,
    supported: bool,
}

#[derive(Clone)]
struct SpaceEyes {
    tool_router: ToolRouter<Self>,
    catalog: Arc<[Body]>,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Search {
    /// Case-insensitive ID or catalog name. Omit to list all objects.
    query: Option<String>,
    /// Zero-based result offset. Up to 25 matches per page.
    offset: Option<usize>,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Scale {
    UnixUtc,
    J2000Tdb,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Time {
    from: Scale,
    /// Seconds, never milliseconds.
    seconds: f64,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Nearby,
    System,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
struct Scene {
    /// Exact supported SpaceEyes catalog ID.
    target_id: String,
    /// Optional J2000 TDB seconds. When present, pause on this epoch.
    tdb: Option<f64>,
    mode: Option<Mode>,
}

fn invalid(message: &str) -> ErrorData {
    ErrorData::invalid_params(message.to_owned(), None)
}

#[tool_router]
impl SpaceEyes {
    #[tool(description = "Inspect the offline SpaceEyes service and catalog coverage.")]
    fn spaceeyes_info(&self) -> CallToolResult {
        CallToolResult::structured(json!({
            "version":VERSION,"catalog_count":self.catalog.len(),
            "source":"SpaceEyes solarCatalog (build snapshot)",
            "capabilities":["catalog","time_conversion","scene_link"],
            "live_ephemeris":false,"controls_browser":false
        }))
    }

    #[tool(
        description = "Find SpaceEyes object IDs by name or ID. Catalog presence does not guarantee orbital data at a date."
    )]
    fn spaceeyes_search(&self, Parameters(args): Parameters<Search>) -> Reply {
        let q = args.query.unwrap_or_default();
        if q.len() > 256 {
            return Err(invalid("query exceeds 256 bytes"));
        }
        let q = q.trim().to_lowercase();
        let mut matches: Vec<_> = self
            .catalog
            .iter()
            .filter(|b| b.id.to_lowercase().contains(&q) || b.name.to_lowercase().contains(&q))
            .collect();
        matches.sort_by_key(|b| b.id.to_lowercase() != q);
        let start = args.offset.unwrap_or_default().min(matches.len());
        let end = (start + 25).min(matches.len());
        Ok(CallToolResult::structured(
            json!({"total":matches.len(),"items":&matches[start..end],"next_offset":(end<matches.len()).then_some(end)}),
        ))
    }

    #[tool(
        description = "Convert Unix UTC seconds and J2000 TDB seconds with the SpaceEyes core. Unix folds leap seconds."
    )]
    fn spaceeyes_time(&self, Parameters(args): Parameters<Time>) -> Reply {
        let t = args.seconds;
        let (utc, tdb) = match args.from {
            Scale::UnixUtc => (
                t,
                spaceeyes_core::WasmCore::default()
                    .utc_to_tdb(t)
                    .map_err(|_| invalid("Invalid Unix seconds"))?,
            ),
            Scale::J2000Tdb => (
                spaceeyes_core::time_conversion::tdb_to_utc_unix(t)
                    .map_err(|_| invalid("Invalid TDB seconds"))?,
                t,
            ),
        };
        Ok(CallToolResult::structured(
            json!({"unix_utc":utc,"j2000_tdb":tdb}),
        ))
    }

    #[tool(
        description = "Generate a SpaceEyes URL. Does not open a browser or check live DYN availability."
    )]
    fn spaceeyes_scene(&self, Parameters(args): Parameters<Scene>) -> Reply {
        let body = self
            .catalog
            .iter()
            .find(|b| b.id == args.target_id && b.supported)
            .ok_or_else(|| invalid("Unknown or unsupported target_id"))?;
        let mode = match args.mode.unwrap_or(Mode::Nearby) {
            Mode::Nearby => "nearby",
            Mode::System => "system",
        };
        let mut url = format!("https://www.spaceeyes.cn/#/{}?mode={mode}", body.id);
        if let Some(t) = args.tdb {
            if !t.is_finite() || t.abs() > 1e12 {
                return Err(invalid("TDB seconds outside scene link range"));
            }
            url.push_str(&format!("&tdb={t}&play=0"));
        }
        Ok(CallToolResult::structured(
            json!({"url":url,"target_id":body.id}),
        ))
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for SpaceEyes {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("spaceeyes-mcp", VERSION))
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let catalog: Vec<Body> =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/catalog.json")))?;
    let server = SpaceEyes {
        tool_router: SpaceEyes::tool_router(),
        catalog: catalog.into(),
    };
    server
        .serve(rmcp::transport::stdio())
        .await?
        .waiting()
        .await?;
    Ok(())
}
