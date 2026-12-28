// A fixed, synthetic two-day snapshot. All monetary fields are integer paise.
export const shop = { name: "Sharma Kirana", owner: "Rajesh Sharma", date: "Monday, 28 December" };

export const products = [
  { name: "Tata Salt", pack: "1 kg", unit: "packs", stock: 2, threshold: 5, price: 2800, art: "salt" },
  { name: "Amul Taaza Milk", pack: "500 ml", unit: "pouches", stock: 3, threshold: 6, price: 2900, art: "milk" },
  { name: "Fortune Sunlite Oil", pack: "1 L", unit: "bottles", stock: 1, threshold: 4, price: 14500, art: "oil" },
  { name: "Aashirvaad Atta", pack: "5 kg", unit: "bags", stock: 0, threshold: 2, price: 29500, art: "atta" },
  { name: "India Gate Basmati Rice", pack: "1 kg", unit: "packs", stock: 18, threshold: 5, price: 13500, art: "rice" },
  { name: "Toor Dal", pack: "Loose", unit: "kg", stock: 11.5, threshold: 5, price: 15800, art: "dal" },
  { name: "Parle-G Biscuits", pack: "80 g", unit: "packs", stock: 36, threshold: 10, price: 1000, art: "biscuits" },
  { name: "Tata Tea Gold", pack: "250 g", unit: "packs", stock: 12, threshold: 4, price: 15500, art: "tea" },
  { name: "Surf Excel Easy Wash", pack: "1 kg", unit: "packs", stock: 8, threshold: 3, price: 13900, art: "wash" },
  { name: "Sugar", pack: "Loose", unit: "kg", stock: 24.75, threshold: 6, price: 4750, art: "sugar" },
  { name: "Maggi Masala Noodles", pack: "70 g", unit: "packs", stock: 30, threshold: 10, price: 1400, art: "noodles" },
  { name: "Britannia Good Day", pack: "100 g", unit: "packs", stock: 16, threshold: 6, price: 2500, art: "cookies" },
];
export type Product = (typeof products)[number];
export const isLow = (product: Product) => product.stock <= product.threshold;
export const lowStock = products.filter(isLow);

export const customers = [
  { name: "Sunita Devi", opening: 128000 },
  { name: "Amit Verma", opening: 210000 },
  { name: "Ramesh Gupta", opening: 86000 },
  { name: "Neha Patel", opening: 45000 },
  { name: "Imran Khan", opening: 132000 },
  { name: "Kavita Joshi", opening: 95000 },
  { name: "Mohan Lal", opening: 40000 },
];

export const types = ["Sale", "Purchase", "Expense", "Repayment"] as const;
export type Kind = (typeof types)[number];
export type Entry = {
  kind: Kind;
  time: string;
  amount: number;
  customer?: string;
  credit?: number;
  note?: string;
  items?: number;
};
export const today: Entry[] = [
  { time: "6:42 pm", kind: "Sale", amount: 34500, items: 5 },
  { time: "6:15 pm", kind: "Sale", customer: "Sunita Devi", amount: 58000, credit: 58000, items: 7 },
  { time: "5:50 pm", kind: "Purchase", note: "Gupta Traders", amount: 245000, items: 12 },
  { time: "5:32 pm", kind: "Repayment", customer: "Amit Verma", amount: 50000 },
  { time: "5:05 pm", kind: "Expense", note: "Delivery charges", amount: 18000 },
  { time: "4:26 pm", kind: "Sale", amount: 89500, items: 9 },
  { time: "4:02 pm", kind: "Sale", amount: 23500, items: 4 },
  { time: "3:48 pm", kind: "Sale", customer: "Ramesh Gupta", amount: 155000, credit: 105000, items: 14 },
  { time: "3:20 pm", kind: "Sale", amount: 112000, items: 10 },
  { time: "2:45 pm", kind: "Sale", amount: 23000, credit: 23000, customer: "Neha Patel", items: 3 },
  { time: "2:05 pm", kind: "Expense", note: "Shop cleaning", amount: 50000 },
  { time: "1:32 pm", kind: "Sale", amount: 218000, items: 22 },
  { time: "1:10 pm", kind: "Sale", amount: 42500, items: 6 },
  { time: "12:20 pm", kind: "Repayment", customer: "Mohan Lal", amount: 40000 },
  { time: "11:45 am", kind: "Sale", amount: 136000, items: 12 },
  { time: "11:05 am", kind: "Sale", amount: 59500, items: 8 },
  { time: "10:38 am", kind: "Purchase", note: "Shree Distributors", amount: 180000, items: 10 },
  { time: "10:12 am", kind: "Sale", amount: 175000, items: 16 },
  { time: "9:46 am", kind: "Sale", amount: 72000, items: 8 },
  { time: "8:55 am", kind: "Sale", amount: 49500, items: 4 },
];
export const yesterday: Entry[] = [
  { time: "7:12 pm", kind: "Sale", amount: 125000, items: 14 },
  { time: "6:02 pm", kind: "Sale", amount: 37200, items: 6 },
  { time: "5:10 pm", kind: "Sale", amount: 145000, credit: 45000, customer: "Imran Khan", items: 11 },
  { time: "4:35 pm", kind: "Purchase", amount: 316000, note: "Gupta Traders", items: 17 },
  { time: "3:50 pm", kind: "Sale", amount: 214000, items: 19 },
  { time: "2:40 pm", kind: "Sale", amount: 89500, items: 8 },
  { time: "1:29 pm", kind: "Sale", amount: 123000, items: 11 },
  { time: "12:16 pm", kind: "Expense", note: "Electricity bill", amount: 128000 },
  { time: "11:20 am", kind: "Sale", amount: 23000, items: 3 },
  { time: "10:32 am", kind: "Sale", amount: 198000, items: 16 },
  { time: "9:10 am", kind: "Sale", amount: 55500, items: 6 },
];

export const days = { Today: today, Yesterday: yesterday };
export const activity = Object.entries(days).flatMap(([day, entries]) =>
  entries.map((entry) => ({ ...entry, day })),
);

export function summarize(entries: Entry[]) {
  const total = (kind: Kind) => entries.reduce((sum, e) => sum + (e.kind === kind ? e.amount : 0), 0);
  const sales = total("Sale");
  const credit = entries.reduce((sum, e) => sum + (e.credit ?? 0), 0);
  return { sales, credit, received: sales - credit, purchases: total("Purchase"),
    expenses: total("Expense"), repayments: total("Repayment") };
}

export const accounts = customers.map(({ name, opening }) => {
  const entries = activity.filter((e) => e.customer === name);
  const { credit, repayments } = summarize(entries);
  return { name, opening, entries, balance: opening + credit - repayments };
}).sort((a, b) => b.balance - a.balance);

export const outstanding = accounts.reduce((sum, a) => sum + a.balance, 0);

export function money(paise: number) {
  const fraction = paise % 100;
  return "₹" + Math.trunc(paise / 100).toLocaleString("en-IN") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "");
}
