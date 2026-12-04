import Constants from "expo-constants";
import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { Card, Page, useUI } from "../../components/ui";

const destinations=[
 {path:"/(tabs)/bills",title:"Bills",subtitle:"Upcoming and recurring payments"},
 {path:"/(tabs)/forecast",title:"Forecast",subtitle:"Expected income, spending and savings"},
 {path:"/(tabs)/manage",title:"Manage finances",subtitle:"Subscriptions, debts, income and categories"},
 {path:"/(tabs)/planning",title:"Plans & goals",subtitle:"Budgets, goals, notes and tags"},
] as const;
export default function More(){
 const {styles,colors}=useUI();
 return <Page><Text style={styles.muted}>WORKSPACE</Text><Text accessibilityRole="header" style={styles.title}>More</Text><Card>{destinations.map((item,index)=><Pressable key={item.path} accessibilityRole="button" onPress={()=>router.push(item.path)} style={({pressed})=>[styles.row,{paddingVertical:12,borderTopWidth:index?1:0,borderTopColor:colors.line,opacity:pressed?.7:1}]}><View style={styles.grow}><Text style={styles.heading}>{item.title}</Text><Text style={styles.muted}>{item.subtitle}</Text></View><Text style={styles.heading}>›</Text></Pressable>)}</Card><Text style={styles.muted}>Money Monkeys · {Constants.expoConfig?.version ?? "Version unavailable"}</Text></Page>;
}
