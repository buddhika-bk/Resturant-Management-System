import {HugeiconsIcon} from '@hugeicons/react';
import {
  Add01Icon, Alert02Icon, ArrowDown01Icon, ArrowDownRight01Icon, ArrowRight01Icon, ArrowUpRight01Icon,
  Audit01Icon, BankIcon, BarcodeScanIcon, Calendar03Icon, Cancel01Icon, Cash01Icon, ChartIncreaseIcon,
  CreditCardIcon, DashboardSquare01Icon, Download04Icon, Edit02Icon, FilterIcon, HelpCircleIcon,
  Invoice01Icon, Layers01Icon, Leaf01Icon, LinkSquare02Icon, LockKeyIcon, Logout01Icon, Menu01Icon,
  MinusSignIcon, Moon01Icon, MoreHorizontalIcon, Notification01Icon, PackageIcon, PackageOpenIcon, PrinterIcon,
  ReceiptDollarIcon, Search01Icon, Settings01Icon, ShoppingCart01Icon, SmartPhone01Icon, Store01Icon,
  Sun01Icon, Tick02Icon, UserGroupIcon, UserMultipleIcon, ChefHatIcon, UserAccountIcon, Clock01Icon,
  HierarchySquare01Icon, RefreshIcon, FullScreenIcon, ServingFoodIcon, DeliveryTruck01Icon,
} from '@hugeicons/core-free-icons';

const glyphs = {
  leaf:Leaf01Icon,dashboard:DashboardSquare01Icon,pos:ShoppingCart01Icon,package:PackageIcon,inventory:PackageOpenIcon,
  sales:ReceiptDollarIcon,customers:UserMultipleIcon,team:UserGroupIcon,stores:Store01Icon,devices:SmartPhone01Icon,
  reports:ChartIncreaseIcon,cash:Cash01Icon,settings:Settings01Icon,billing:CreditCardIcon,audit:Audit01Icon,plans:Layers01Icon,
  search:Search01Icon,bell:Notification01Icon,chevron:ArrowDown01Icon,plus:Add01Icon,minus:MinusSignIcon,arrow:ArrowUpRight01Icon,
  downright:ArrowDownRight01Icon,right:ArrowRight01Icon,download:Download04Icon,close:Cancel01Icon,menu:Menu01Icon,
  check:Tick02Icon,warning:Alert02Icon,more:MoreHorizontalIcon,edit:Edit02Icon,calendar:Calendar03Icon,card:CreditCardIcon,
  bank:BankIcon,lock:LockKeyIcon,logout:Logout01Icon,receipt:Invoice01Icon,filter:FilterIcon,external:LinkSquare02Icon,
  help:HelpCircleIcon,barcode:BarcodeScanIcon,print:PrinterIcon,moon:Moon01Icon,sun:Sun01Icon,
  kitchen:ChefHatIcon,hr:UserAccountIcon,clock:Clock01Icon,chart:HierarchySquare01Icon,refresh:RefreshIcon,fullscreen:FullScreenIcon,serve:ServingFoodIcon,truck:DeliveryTruck01Icon,
};

export function Icon({name,size=20}) {
  return <HugeiconsIcon icon={glyphs[name] || HelpCircleIcon} size={size} strokeWidth={1.7} aria-hidden="true"/>;
}
