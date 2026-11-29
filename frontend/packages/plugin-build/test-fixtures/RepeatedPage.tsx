import * as UI from "@plugmatica/ui-kit";

const actions = { refresh: () => undefined, save: () => undefined };

export function RepeatedPage() {
  return (
    <>
      <UI.Form
        extension="records-secondary"
        form={{} as any}
        onSubmit={() => undefined}
      >
        <UI.Form.Fields>
          <UI.Form.Input name="name" />
        </UI.Form.Fields>
        <UI.Form.Actions>
          <UI.Button action={actions.save}>Save</UI.Button>
        </UI.Form.Actions>
      </UI.Form>
      <UI.Button extension="shared-refresh" action={actions.refresh}>
        Refresh
      </UI.Button>
      <UI.Button extension="shared-refresh" action={actions.refresh}>
        Refresh again
      </UI.Button>
    </>
  );
}
