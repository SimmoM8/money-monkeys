import { useState } from "react";
import { Text, View } from "react-native";
import { categoryLabel, type Category } from "@money-monkeys/core";
import { Button, useUI } from "../../components/ui";

export default function CategoryPicker({ categories, value, onChange, disabled }: { categories: readonly Category[]; value: string; onChange: (value: string) => void; disabled: boolean }) {
 const {styles}=useUI();
  const [open, setOpen] = useState(false);
  return <View style={{ gap: 6 }}><Text style={styles.label}>Category</Text>
    <Button title={categoryLabel(categories, value) + (open ? " · Close" : " · Change")} secondary disabled={disabled} onPress={() => setOpen(!open)} />
    {open && <View style={styles.row}>{categories.map((row) => <Button key={row.id} title={row.name + " (" + row.kind + ")"}
      secondary={row.key !== value} disabled={disabled} onPress={() => { onChange(row.key); setOpen(false); }} />)}</View>}
  </View>;
}
