import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import theme from "../constants/theme";

export default function FacePaymentConfirmacao() {
 const router=useRouter(); const params=useLocalSearchParams(); const [pin,setPin]=useState("");
 const valor=Number(params.amount||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
 const confirmar=()=>Alert.alert("Integração pendente","A leitura facial e a validação do PIN precisam ser implementadas pelo backend. Nenhuma transação foi aprovada ou movimentada.",[{text:"Entendi",onPress:()=>router.replace("/dashboard")}]);
 return <View style={s.screen}>
  <Pressable onPress={()=>router.back()}><Text style={s.back}>‹ Voltar</Text></Pressable>
  <Text style={s.brand}>PARABON BANK</Text><Text style={s.title}>Confirmação do Face Payment</Text>
  <View style={s.face}><Text style={s.faceIcon}>◎</Text><Text style={s.faceTitle}>Área de leitura facial</Text><Text style={s.hint}>Componente provisório: o backend substituirá esta área pela leitura e verificação facial.</Text></View>
  <View style={s.card}><Text style={s.label}>Valor</Text><Text style={s.value}>{valor}</Text><Text style={s.label}>Método</Text><Text style={s.info}>{params.method==="CREDITO"?"Crédito":"Débito"} · {params.installments||1}x</Text></View>
  <Text style={s.label}>PIN de segurança do pagador</Text>
  <TextInput value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} placeholder="Digite seu PIN de 6 dígitos" style={s.input}/>
  <Pressable onPress={confirmar} style={s.button}><Text style={s.buttonText}>Validar e confirmar pagamento</Text></Pressable>
  <Text style={s.hint}>Protótipo visual. A confirmação está bloqueada até a integração segura de rosto + PIN no backend.</Text>
 </View>;
}
const s=StyleSheet.create({screen:{flex:1,backgroundColor:theme.colors.cream,padding:24},back:{color:theme.colors.wine,marginBottom:20,fontSize:16},brand:{color:theme.colors.wine,fontWeight:"700",letterSpacing:2,fontSize:12},title:{fontSize:26,fontWeight:"700",color:theme.colors.espresso,marginTop:10,marginBottom:22},face:{backgroundColor:theme.colors.burgundy,borderRadius:18,padding:24,alignItems:"center",minHeight:190,justifyContent:"center"},faceIcon:{fontSize:58,color:theme.colors.roseDust},faceTitle:{color:theme.colors.white,fontSize:18,fontWeight:"700",marginTop:8},hint:{fontSize:12,color:"#766A65",lineHeight:18,marginTop:10,textAlign:"center"},faceHint:{color:theme.colors.roseDust},card:{backgroundColor:theme.colors.white,padding:18,borderRadius:14,marginTop:18},label:{fontWeight:"700",color:theme.colors.espresso,marginTop:16,marginBottom:8},value:{fontSize:27,fontWeight:"700",color:theme.colors.burgundy},info:{color:theme.colors.espresso},input:{backgroundColor:theme.colors.white,borderRadius:12,padding:16,fontSize:18,letterSpacing:8},button:{backgroundColor:theme.colors.burgundy,padding:17,borderRadius:13,alignItems:"center",marginTop:20},buttonText:{color:theme.colors.white,fontWeight:"700"}});
