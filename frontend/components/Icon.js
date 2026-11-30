// Ícone do app: um lugar só para todos os ícones (nada de emoji ou símbolo solto no texto).
//
// Usa os ícones Ionicons que já vêm com o Expo (@expo/vector-icons, licença MIT, sem baixar nada).
// O único que não existe no Ionicons é o de pagamento por aproximação: esse vem do
// MaterialCommunityIcons (mesmo pacote, mesma licença).
//
// Uso: <Icon name="card-outline" size={20} color={theme.colors.burgundy} />
//      <Icon name="contactless" />  (símbolo oficial de aproximação)

import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";

import theme from "../constants/theme";

// Nomes nossos que apontam para outra família de ícones.
const OUTRAS = {
  contactless: { familia: MaterialCommunityIcons, nome: "contactless-payment" },
};

export default function Icon({ name, size = 20, color = theme.colors.burgundy, style }) {
  const outro = OUTRAS[name];
  if (outro) {
    const Familia = outro.familia;
    return <Familia name={outro.nome} size={size} color={color} style={style} />;
  }
  return <Ionicons name={name} size={size} color={color} style={style} />;
}
