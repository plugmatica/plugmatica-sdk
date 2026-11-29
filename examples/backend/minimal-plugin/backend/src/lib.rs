use plugmatica_sdk::prelude::*;

#[derive(Clone, Debug, Serialize, Deserialize, PluginEntity)]
#[plugin_entity(name = "note", version = 1, visibility = "public")]
#[serde(rename_all = "camelCase")]
pub struct Note {
    #[plugin_id]
    pub id: PluginId,
    #[plugin_index]
    pub title: String,
    pub body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateNote {
    title: String,
    body: String,
}

fn create_note(ctx: PluginContext, request: Request) -> Result<Response> {
    let input: CreateNote = request.json()?;
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(Error::bad_request(
            "note_title_required",
            "title is required",
        ));
    }

    let stored = ctx.data().repository::<Note>().create(Note {
        id: PluginId::new(),
        title,
        body: input.body,
    })?;

    Response::created().json(json!({
        "pid": stored.pid,
        "note": stored.value,
    }))
}

fn get_note(ctx: PluginContext, request: Request) -> Result<Response> {
    let note_pid = request.param("notePid")?;
    let stored = ctx
        .data()
        .repository::<Note>()
        .get(note_pid)?
        .ok_or_else(|| Error::bad_request("note_not_found", "note was not found"))?;

    Response::ok().json(json!({
        "pid": stored.pid,
        "note": stored.value,
    }))
}

#[plugin]
pub fn register_plugin(registry: &mut PluginRegistry) {
    registry
        .entity_with_access::<Note>(EntityAccessProfile::inherit())
        .route(Method::Post, "/notes", create_note)
        .route(Method::Get, "/notes/{notePid}", get_note);
}

pub fn descriptor() -> plugmatica_sdk::__private::plugmatica_protocol::PluginBackendDescriptor {
    let mut registry = PluginRegistry::new();
    register_plugin(&mut registry);
    registry.descriptor()
}
