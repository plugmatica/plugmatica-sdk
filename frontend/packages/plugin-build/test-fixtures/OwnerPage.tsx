import { Button, Card, DataTable, Form } from "@plugmatica/ui-kit";

const actions = {
  refresh: () => undefined,
  save: () => undefined,
};

const columns = [{ accessorKey: "name" }];

export function OwnerPage() {
  return (
    <Card extension="records-summary">
      <Button action={actions.refresh}>Refresh</Button>
      <Form extension="editor" form={{} as any} onSubmit={() => undefined}>
        <Form.Fields>
          <Form.Input name="name" />
          <Form.Select name="status" options={[]} />
        </Form.Fields>
        <Form.Actions>
          <Button action={actions.save} type="submit">
            Save
          </Button>
        </Form.Actions>
      </Form>
      <DataTable columns={columns} data={[]} />
    </Card>
  );
}
