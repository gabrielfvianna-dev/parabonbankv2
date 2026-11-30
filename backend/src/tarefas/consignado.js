// Débito automático das parcelas (consignado CLT, capital de giro, Pronampe e antecipação).
//
// Roda quando os módulos sobem e depois de hora em hora:
//   0. Emite o carnê (boletos) das parcelas que ainda não têm boleto (empréstimos antigos).
//   1. Toda parcela vencida e não paga passa a ATRASADA: isso entra no "quão bem paga" do limite.
//   2. Cada parcela de débito automático que venceu é descontada da conta, se houver saldo,
//      e o boleto programado dela recebe baixa (PAGA). Sem saldo, fica ATRASADA e tenta de novo.
//   3. Consignado: desconta só o valor da parcela (é desconto em folha).
//      Os outros, pagos depois do vencimento: entram multa de 2% e mora de 1% ao mês (contrato).
// O débito automático nunca usa o limite da conta: só desconta se o saldo cobre tudo.
// Se a pessoa já pagou o boleto antes, a parcela está PAGA e o débito não acontece.

"use strict";

const { consultar, transacao } = require("../db");
const movimentacao = require("../servicos/movimentacao");
const boletosParcelas = require("../servicos/boletosParcelas");
const credito = require("../servicos/credito");

const UMA_HORA = 60 * 60 * 1000;
let rodando = false;

async function descontarParcela(parcela, descricaoCifrada) {
  try {
    return await transacao(async (sql) => {
      const [atual] = await sql("SELECT status FROM parcela_emprestimo WHERE id = ? FOR UPDATE", [parcela.id]);
      if (!atual || atual.status === "PAGA" || atual.status === "CANCELADA") return "ja_paga";
      const travadas = await movimentacao.travarContas(sql, [parcela.conta_id]);
      const conta = travadas[Number(parcela.conta_id)];
      const cobranca = parcela.tipo === credito.TIPOS.CONSIGNADO
        ? { ...credito.valorDaParcelaHoje({ ...parcela, dias_atraso: 0 }) } // desconto em folha: sem encargos
        : credito.valorDaParcelaHoje(parcela);
      if (conta.saldo < cobranca.total) {
        await sql("UPDATE parcela_emprestimo SET status = 'ATRASADA' WHERE id = ? AND vencimento < CURDATE()", [parcela.id]);
        return "sem_saldo";
      }
      await credito.liquidarParcela(sql, {
        parcela, conta, cobranca, descricaoCifrada, usuario: { clienteId: parcela.cliente_id },
        acao: "DEBITO_AUTOMATICO_PARCELA",
      });
      return "descontada";
    });
  } catch (erro) {
    if (erro.message === "Essa parcela já está paga.") return "ja_paga";
    throw erro;
  }
}

// Uma rodada. clienteId (opcional) limita a um cliente: usado pelo teste em /api/dev.
async function processar({ clienteId = null } = {}) {
  if (rodando) return { descontadas: 0, semSaldo: 0 };
  rodando = true;
  try {
    await boletosParcelas.garantirBoletos(); // carnê dos empréstimos antigos

    await consultar(
      `UPDATE parcela_emprestimo SET status = 'ATRASADA'
        WHERE status = 'ABERTA' AND vencimento < CURDATE()`,
    );

    const filtro = clienteId ? "AND e.cliente_id = ?" : "";
    const parcelas = await consultar(
      `SELECT p.id, p.emprestimo_id, p.numero_parcela, p.valor, e.conta_id, e.cliente_id, e.tipo,
              GREATEST(DATEDIFF(CURDATE(), p.vencimento), 0) AS dias_atraso
         FROM parcela_emprestimo p JOIN emprestimo e ON e.id = p.emprestimo_id
        WHERE e.tipo IN (?) AND e.status = 'CONTRATADO'
          AND p.status IN ('ABERTA','ATRASADA') AND p.vencimento <= CURDATE() ${filtro}
        ORDER BY p.vencimento, p.id LIMIT 200`,
      clienteId ? [credito.DEBITO_AUTOMATICO, clienteId] : [credito.DEBITO_AUTOMATICO],
    );
    if (!parcelas.length) return { descontadas: 0, semSaldo: 0 };

    const descricoes = await movimentacao.cifrarDescricoes(
      parcelas.map((p) => `Parcela ${p.numero_parcela} do ${credito.NOMES[p.tipo].toLowerCase()} (débito automático)`),
    );
    const resultado = { descontadas: 0, semSaldo: 0 };
    for (const [i, parcela] of parcelas.entries()) {
      try {
        const situacao = await descontarParcela(parcela, descricoes[i]);
        if (situacao === "descontada") resultado.descontadas++;
        if (situacao === "sem_saldo") resultado.semSaldo++;
      } catch (erro) {
        console.error("erro no débito automático:", erro.code || erro.name);
      }
    }
    if (resultado.descontadas || resultado.semSaldo) {
      console.log(`débito automático: ${resultado.descontadas} parcela(s) descontada(s), ${resultado.semSaldo} sem saldo.`);
    }
    return resultado;
  } finally {
    rodando = false;
  }
}

function iniciar() {
  const rodar = () => processar().catch((erro) => console.error("erro no débito automático:", erro.code || erro.name));
  setTimeout(rodar, 15 * 1000).unref(); // primeira rodada logo depois de subir
  setInterval(rodar, UMA_HORA).unref();
}

module.exports = { processar, iniciar };
