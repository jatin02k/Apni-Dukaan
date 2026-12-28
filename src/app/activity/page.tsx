import { Activity } from "@/modules/shop/screens";
import { Screen } from "@/modules/shop/ui";

export const metadata = { title: "Activity" };

export default function ActivityPage() {
  return <Screen name="activity records"><Activity /></Screen>;
}
