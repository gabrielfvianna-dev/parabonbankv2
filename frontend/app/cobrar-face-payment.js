import { useMemo, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import theme from "../constants/theme";

const moeda = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function CobrarFacePayment() {
  const router = useRouter();
  const [metodo, setMetodo] = useState("DEBITO");
  const [valor, setValor] = useState("");
  const [parcelas, setParcelas] = useState(1);
  const valorNumero = useMemo(() => Number(valor.replace(",", ".")), [valor]);
  const valido = Number.isFinite(valorNumero) && valorNumero > 0;
  const permiteParcelar = metodo === "CREDITO" && valorNumero > 50;

  const continuar = () => {
    if (!valido) return Alert.alert("Valor inválido", "Informe um valor maior que zero.");
    if (permiteParcelar && (parcelas < 1 || parcelas > 4)) return;
    router.push({ pathname: "/face-payment-confirmacao", params: { amount: String(valorNumero), method: metodo, installments: String(permiteParcelar ? parcelas : 1) } });
  };

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()}><Text style={s.back}>‹ Voltar</Text></Pressable>
        <Text style={s.brand}>PARABON BANK</Text>
        <Text style={s.title}>Cobrar com Face Payment</Text>
        <Text style={s.subtitle}>Informe como o cliente deseja pagar e o valor da venda.</Text>

        <Text style={s.label}>Forma de pagamento</Text>
        <View style={s.row}>
          {["DEBITO", "CREDITO"].map((m) => (
            <Pressable key={m} onPress={() => { setMetodo(m); setParcelas(1); }} style={[s.choice, metodo === m && s.choiceActive]}>
              <Text style={[s.choiceText, metodo === m && s.choiceTextActive]}>{m === "DEBITO" ? "Débito" : "Crédito"}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={s.label}>Valor da cobrança</Text>
        <View style={s.amountBox}><Text style={s.currency}>R$</Text><TextInput value={valor} onChangeText={setValor} keyboardType="decimal-pad" placeholder="0,00" style={s.amountInput} /></View>

        {permiteParcelar ? (
          <View style={s.panel}>
            <Text style={s.label}>Parcelamento (até 4 vezes)</Text>
            <View style={s.row}>
              {[1,2,3,4].map((n) => <Pressable key={n} onPress={() => setParcelas(n)} style={[s.installment, parcelas === n && s.choiceActive]}><Text style={[s.choiceText, parcelas === n && s.choiceTextActive]}>{n}x</Text></Pressable>)}
            </View>
            <Text style={s.hint}>{parcelas}x de {moeda(valorNumero / parcelas)}</Text>
          </View>
        ) : metodo === "CREDITO" ? <Text style={s.hint}>Parcelamento disponível para compras acima de R$ 50,00.</Text> : null}

        <View style={s.summary}>
          <Text style={s.summaryLabel}>Total da cobrança</Text>
          <Text style={s.summaryValue}>{valido ? moeda(valorNumero) : "R$ 0,00"}</Text>
          <Text style={s.hint}>{metodo === "DEBITO" ? "O valor será debitado da conta do pagador após validação." : "O valor será lançado na fatura do pagador após validação."}</Text>
        </View>

        <Pressable disabled={!valido} onPress={continuar} style={[s.primary, !valido && s.disabled]}><Text style={s.primaryText}>Continuar para identificação</Text></Pressable>
        <Text style={s.notice}>A confirmação facial e o PIN serão validados pelo serviço de Face Payment. Nenhuma cobrança é realizada nesta etapa.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
 screen:{flex:1,backgroundColor:theme.colors.cream},content:{padding:24,paddingBottom:40},
 back:{color:theme.colors.wine,fontSize:16,marginBottom:20},brand:{color:theme.colors.wine,fontWeight:"700",letterSpacing:2,fontSize:12},
 title:{fontSize:27,fontWeight:"700",color:theme.colors.espresso,marginTop:10},subtitle:{color:theme.colors.espresso,marginTop:8,marginBottom:24,lineHeight:21},
 label:{color:theme.colors.espresso,fontWeight:"700",marginBottom:10,marginTop:16},row:{flexDirection:"row",gap:10},
 choice:{flex:1,padding:15,borderRadius:12,backgroundColor:theme.colors.white,alignItems:"center",borderWidth:1,borderColor:"#E5D9D4"},
 choiceActive:{backgroundColor:theme.colors.burgundy,borderColor:theme.colors.burgundy},choiceText:{color:theme.colors.espresso,fontWeight:"700"},choiceTextActive:{color:theme.colors.white},
 amountBox:{backgroundColor:theme.colors.white,borderRadius:14,paddingHorizontal:16,flexDirection:"row",alignItems:"center"},currency:{fontSize:20,color:theme.colors.espresso,fontWeight:"700"},amountInput:{flex:1,padding:16,fontSize:26,color:theme.colors.espresso},
 panel:{marginTop:14},installment:{flex:1,padding:13,alignItems:"center",borderRadius:10,backgroundColor:theme.colors.white},
 hint:{color:"#766A65",fontSize:12,marginTop:9,lineHeight:18},summary:{backgroundColor:theme.colors.white,borderRadius:16,padding:18,marginTop:24},summaryLabel:{color:"#766A65"},summaryValue:{fontSize:28,fontWeight:"700",color:theme.colors.burgundy,marginTop:5},
 primary:{backgroundColor:theme.colors.burgundy,padding:17,borderRadius:14,alignItems:"center",marginTop:22},primaryText:{color:theme.colors.white,fontWeight:"700"},disabled:{opacity:.45},notice:{fontSize:11,color:"#766A65",lineHeight:17,textAlign:"center",marginTop:14}
});