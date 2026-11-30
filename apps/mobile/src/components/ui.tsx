import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
 useColorScheme, type TextInputProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ReactNode } from "react";

export const spacing={xs:4,sm:8,md:12,lg:16,xl:24,xxl:32};
export const radius={small:9,card:14,large:20};
const light={background:"#f5f6f7",panel:"#ffffff",subtle:"#f0f3f5",text:"#19252d",muted:"#52616c",green:"#17684f",positive:"#17684f",danger:"#a42635",line:"#dce2e7",accentSoft:"#e2f1e9",warning:"#805512",warningSoft:"#fff4d9",focus:"#2672bd"};
const dark={background:"#111a21",panel:"#1b2730",subtle:"#24333e",text:"#edf3f6",muted:"#b0bec9",green:"#23765d",positive:"#a4e7c7",danger:"#ffadb6",line:"#394b57",accentSoft:"#233f36",warning:"#f2ce86",warningSoft:"#3c3120",focus:"#91c9ff"};
function makeTheme(colors:typeof light){
 const styles=StyleSheet.create({
  safe:{flex:1,backgroundColor:colors.background},
  page:{padding:spacing.lg,gap:spacing.lg,paddingBottom:spacing.xxl},
  title:{fontSize:30,fontWeight:"700",color:colors.text,letterSpacing:-.8},
  heading:{fontSize:18,fontWeight:"650",color:colors.text,letterSpacing:-.3},
  text:{fontSize:15,lineHeight:22,color:colors.text},
  muted:{fontSize:13,lineHeight:19,color:colors.muted},
  error:{fontSize:14,lineHeight:20,color:colors.danger},
  card:{backgroundColor:colors.panel,borderColor:colors.line,borderWidth:1,borderRadius:radius.card,padding:spacing.lg,gap:spacing.md},
  row:{flexDirection:"row",alignItems:"center",flexWrap:"wrap",gap:spacing.sm},
  grow:{flex:1,minWidth:0},
  input:{padding:spacing.md,minHeight:48,borderWidth:1,borderColor:colors.line,borderRadius:radius.small,backgroundColor:colors.panel,color:colors.text,fontSize:16},
  label:{fontSize:13,fontWeight:"600",color:colors.text},
  button:{minHeight:46,padding:spacing.md,alignItems:"center",justifyContent:"center",borderRadius:radius.small,backgroundColor:colors.green,borderWidth:1,borderColor:colors.green},
  secondary:{backgroundColor:colors.panel,borderColor:colors.line},
  buttonText:{color:"#fff",fontSize:15,fontWeight:"600",textAlign:"center"},
  secondaryText:{color:colors.text},
  disabled:{opacity:.5},
  amount:{fontSize:26,fontWeight:"700",letterSpacing:-.6,fontVariant:["tabular-nums"],color:colors.text},
  smallAmount:{fontSize:18,fontWeight:"650",fontVariant:["tabular-nums"],color:colors.text},
  notice:{backgroundColor:colors.subtle,padding:spacing.md,borderRadius:radius.card,gap:spacing.sm},
  divider:{height:1,backgroundColor:colors.line},
  chip:{backgroundColor:colors.subtle,borderRadius:30,paddingHorizontal:10,paddingVertical:5,alignSelf:"flex-start"},
  chipText:{fontSize:12,fontWeight:"650",color:colors.muted},
  focus:{borderColor:colors.focus,borderWidth:2},
  pressed:{opacity:.82},
 });
 return {colors,styles};
}
const LIGHT=makeTheme(light),DARK=makeTheme(dark);
export function useUI(){return useColorScheme()==="dark"?DARK:LIGHT;}
export function Page({children,refresh,refreshing=false}:{children:ReactNode;refresh?:()=>void;refreshing?:boolean}){
 const {styles,colors}=useUI();
 return <SafeAreaView style={styles.safe} edges={["top","left","right"]}>
   <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled"
   {...(refresh?{refreshControl:<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.positive} colors={[colors.green]}/>}:{})}>{children}</ScrollView>
 </SafeAreaView>;
}
export function Button({title,onPress,disabled=false,secondary=false}:{title:string;onPress:()=>void;disabled?:boolean;secondary?:boolean}){
 const {styles}=useUI();const [focused,setFocused]=useState(false);
 return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)}
  style={({pressed})=>[styles.button,secondary&&styles.secondary,focused&&styles.focus,pressed&&!disabled&&styles.pressed,disabled&&styles.disabled]}>
   <Text style={[styles.buttonText,secondary&&styles.secondaryText]}>{title}</Text>
 </Pressable>;
}
export function Field({label,onFocus,onBlur,...props}:TextInputProps&{label:string}){
 const {styles,colors}=useUI();const [focused,setFocused]=useState(false);
 return <View style={{gap:spacing.xs}}><Text style={styles.label}>{label}</Text>
 <TextInput accessibilityLabel={label} placeholderTextColor={colors.muted} style={[styles.input,focused&&styles.focus]} onFocus={e=>{setFocused(true);onFocus?.(e);}} onBlur={e=>{setFocused(false);onBlur?.(e);}} {...props}/></View>;
}
export function Card({children}:{children:ReactNode}){const {styles}=useUI();return <View style={styles.card}>{children}</View>;}
export function ErrorText({message}:{message:string}){const {styles}=useUI();return message?<Text accessibilityRole="alert" style={styles.error}>{message}</Text>:null;}
export function Loading(){const {colors}=useUI();return <ActivityIndicator color={colors.positive} accessibilityLabel="Loading"/>;}
