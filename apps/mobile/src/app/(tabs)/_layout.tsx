import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { useAuth } from "../../features/auth/auth";
import { FinanceProvider } from "../../features/finance/finance";
import { useUI } from "../../components/ui";

const glyph=(symbol:string)=>({color,size}:{color:ColorValue|null;size:number})=><Text accessibilityElementsHidden importantForAccessibility="no" style={{...(color!==null?{color}:{}),fontSize:size,fontWeight:"600"}}>{symbol}</Text>;
export default function TabLayout(){
 const {client,session}=useAuth();
 const {colors}=useUI();
 if(!session)return null;
 return <FinanceProvider key={session.user.id} client={client} userId={session.user.id}>
 <Tabs screenOptions={{headerShown:false,tabBarActiveTintColor:colors.positive,tabBarInactiveTintColor:colors.muted,
 tabBarStyle:{backgroundColor:colors.panel,borderTopColor:colors.line},tabBarLabelStyle:{fontSize:11,fontWeight:"600"}}}>
 <Tabs.Screen name="index" options={{title:"Overview",tabBarIcon:glyph("▦")}}/>
 <Tabs.Screen name="cash-flow" options={{title:"Transactions",tabBarIcon:glyph("≡")}}/>
 <Tabs.Screen name="bank" options={{title:"Banks",tabBarIcon:glyph("▥")}}/>
 <Tabs.Screen name="review" options={{title:"Review",tabBarIcon:glyph("✓")}}/>
 <Tabs.Screen name="more" options={{title:"More",tabBarIcon:glyph("•••")}}/>
 <Tabs.Screen name="bills" options={{href:null}}/>
 <Tabs.Screen name="forecast" options={{href:null}}/>
 <Tabs.Screen name="planning" options={{href:null}}/>
 <Tabs.Screen name="manage" options={{href:null}}/>
 </Tabs></FinanceProvider>;
}
