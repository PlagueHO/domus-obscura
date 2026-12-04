use super::*;
use crate::infrastructure::server::configuration::{SaveSoulseekAccount, SoulseekAccountStatus};

pub(super) async fn soulseek_account_status(
    State(api): State<Api>,
) -> ApiResult<Json<SoulseekAccountStatus>> {
    let Some(source) = api.0.backend_configuration.clone() else {
        return Ok(Json(SoulseekAccountStatus {
            available: false,
            reason: Some(
                "Soulseek account setup requires a configured native application host.".into(),
            ),
            configured: false,
            username: None,
            revision: String::new(),
            request_token: None,
        }));
    };
    let status = tokio::task::spawn_blocking(move || source.soulseek_account_status())
        .await
        .map_err(|_| Error::Internal("account status task failed"))??;
    Ok(Json(status))
}

pub(super) async fn save_soulseek_account(
    State(api): State<Api>,
    Json(request): Json<SaveSoulseekAccount>,
) -> ApiResult<Json<SoulseekAccountStatus>> {
    api.require_configuration_write().await?;
    let source = api.0.backend_configuration.clone().ok_or_else(|| {
        Error::Conflict("Soulseek account setup requires a configured application host.".into())
    })?;
    Ok(Json(
        tokio::task::spawn_blocking(move || source.save_soulseek_account(request))
            .await
            .map_err(|_| Error::Internal("account save task failed"))??,
    ))
}
