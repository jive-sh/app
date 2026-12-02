import { useState, type ReactNode } from "react";
import { Dropdown, type DropdownOption } from "../theme/Dropdown";
import { Dim, Row } from "../theme/rows";
import { YStack } from "../theme/tamagui";

export interface ConnectorChoice {
  readonly key: string;
  readonly label: string;
}

export interface ConnectorOption extends ConnectorChoice {
  readonly system: string;
}

export interface ConnectorCategory<Option extends ConnectorOption> extends ConnectorChoice {
  readonly connected: ReadonlyArray<Option>;
  readonly connectable: ReadonlyArray<Option>;
}

type Menu = "categories" | "newCategory" | "connectors" | "newConnector";

export function ConnectorSelectors<Option extends ConnectorOption>({ categories, renderConnector }: {
  readonly categories: ReadonlyArray<ConnectorCategory<Option>>;
  readonly renderConnector: (connector: Option | undefined) => ReactNode;
}) {
  const present = categories.filter((category) => category.connected.length > 0);
  const [menu, setMenu] = useState<Menu>();
  const [categoryKey, setCategoryKey] = useState(present[0]?.key);
  const [selections, setSelections] = useState(() => {
    const initial = new Map<string, { readonly key: string; readonly system: string }>();
    const category = present[0];
    if (category?.connected[0] !== undefined) initial.set(category.key, category.connected[0]);
    return initial;
  });
  const category = categories.find(({ key }) => key === categoryKey) ?? present[0];
  const selection = category === undefined ? undefined : selections.get(category.key);
  const options = category === undefined ? [] : [...category.connected, ...category.connectable];
  const connector = options.find(({ key }) => key === selection?.key)
    ?? options.find(({ system }) => system === selection?.system)
    ?? category?.connected[0];
  const categoriesOpen = menu === "categories" || menu === "newCategory";
  const connectorsOpen = menu === "connectors" || menu === "newConnector";

  const categoryOptions: DropdownOption[] = (menu === "newCategory" ? categories : present).map((choice) => ({
    key: "category:" + choice.key, label: choice.label, selected: choice.key === category?.key,
    onPress: () => { setCategoryKey(choice.key); setMenu(undefined); },
  }));
  if (menu !== "newCategory") categoryOptions.push({ key: "new-category", label: "+ New", onPress: () => setMenu("newCategory") });

  const connectorOptions: DropdownOption[] = (menu === "newConnector" ? category?.connectable ?? [] : category?.connected ?? []).map((choice) => ({
    key: "connector:" + choice.key, label: choice.label, selected: choice.key === connector?.key,
    onPress: () => {
      if (category !== undefined) setSelections((previous) => new Map(previous).set(category.key, { key: choice.key, system: choice.system }));
      setMenu(undefined);
    },
  }));
  if (menu !== "newConnector") connectorOptions.push({ key: "new-connector", label: "+ New", onPress: () => setMenu("newConnector") });

  return (
    <>
      <Dropdown label="Connector category" listLabel="Connector categories" shown={category?.label ?? "+ New"} open={categoriesOpen}
        onToggle={() => setMenu(categoriesOpen ? undefined : "categories")} options={categoryOptions} />
      {category === undefined || categoriesOpen ? null : (
        <Dropdown label="Connector" listLabel="Connectors" shown={connector?.label ?? "+ New"} open={connectorsOpen}
          onToggle={() => setMenu(connectorsOpen ? undefined : "connectors")} options={connectorOptions} />
      )}
      {category !== undefined && (menu === "newConnector" || (menu === undefined && connector === undefined)) && category.connectable.length === 0
        ? <Row><Dim>None yet</Dim></Row> : null}
      <YStack style={{ display: menu === undefined ? "flex" : "none" }}>{renderConnector(connector)}</YStack>
    </>
  );
}
