import { Inventory } from "@/modules/shop/screens";
import { Screen } from "@/modules/shop/ui";

export const metadata = { title: "Inventory" };

export default function InventoryPage() {
  return <Screen name="inventory records"><Inventory /></Screen>;
}
