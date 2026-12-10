/* (155) LIVE DE AJUDA DO PAINEL: o personagem fica no canto, responde dúvidas e guia na própria tela.
   O guia só aponta o caminho: abre telas e janelas, mas nunca toca em Salvar. As respostas vêm de ajuda/manual-live.md (dentro do Worker).
   Cada guia aqui tem o mesmo id citado no manual. */
(function(){
  var C=function(f){ return '#pg-cardapio button[onclick="'+f+'()"]'; }, CFG=function(f){ return '#pg-config .cfgcard[onclick="'+f+'()"]'; }, MZ=function(f){ return '#pg-mesas button[onclick="'+f+'()"]'; };
  var GUIAS={
    produto_novo:{t:'Criar um produto',k:'produto novo cadastrar item prato criar adicionar',p:[{pg:'cardapio',a:C('cdNovo'),tx:'Toque aqui para criar um produto.',c:1},{a:'#cd-foto-box',tx:'Toque aqui para colocar a foto.'},{a:'#cd-nome',tx:'Escreva o nome do produto. É o único campo obrigatório.'},{a:'#cd-preco',tx:'Coloque o preço. Se tiver tamanhos, o preço vem de cada tamanho.'},{a:'#cd-cat',tx:'Escolha a categoria em que ele aparece.'},{a:'#cd-salvar',tx:'Quando terminar, toque em Salvar.',s:1}]},
    produto_opcoes:{t:'Tamanhos, sabores e adicionais',k:'tamanho sabor adicional borda opcoes complemento',p:[{pg:'cardapio',a:C('cdNovo'),tx:'Abra um produto novo, ou toque em um produto da lista.',c:1},{a:'#sh-produto button[onclick="cdAddTam()"]',tx:'Aqui você adiciona os tamanhos, cada um com seu preço.'},{a:'#sh-produto button[onclick="cdAddSab()"]',tx:'Aqui você adiciona os sabores. O cliente precisa escolher.'},{a:'#sh-produto button[onclick="cdAddAd()"]',tx:'Aqui você adiciona os adicionais, com o preço de cada um.'},{a:'#cd-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    categorias:{t:'Criar categorias',k:'categoria grupo secao cozinha bar destino',p:[{pg:'cardapio',a:C('cdAbrirCats'),tx:'Toque em Categorias.',c:1},{a:'#cd-cat-nova',tx:'Escreva o nome da categoria e toque em Adicionar.'},{a:'#cd-cats-lista',tx:'Em cada categoria você coloca a foto e escolhe se os pedidos vão para a Cozinha ou para o Bar.'}]},
    cardapio_foto:{t:'Cardápio por foto',k:'foto cardapio papel fotografar camera subir cadastrar tudo celular',p:[{pg:'cardapio',a:C('cdFotoCardapio'),tx:'Toque aqui. Funciona só no celular: você fotografa as páginas e o sistema cadastra os produtos.'}]},
    cardapio_impresso:{t:'Cardápio impresso',k:'cardapio impresso imprimir grafica pdf folheto menu papel livreto dobras',p:[{pg:'cardapio',a:C('cimpAbrir'),tx:'Toque em Cardápio impresso. Abre a tela para montar o cardápio da gráfica e baixar o PDF (R$ 19,90 por download).'}]},
    importar_planilha:{t:'Importar por planilha',k:'planilha importar excel xlsx lista produtos',p:[{pg:'cardapio',a:C('cdAbrirImport'),tx:'Toque em Importar planilha.',c:1},{a:'#cd-imp-corpo',tx:'Baixe o modelo, preencha um produto por linha e envie. O painel mostra um resumo antes de salvar.'}]},
    fotos_lote:{t:'Colocar fotos em lote',k:'fotos lote varias imagens',p:[{pg:'cardapio',a:C('cdFotosLote'),tx:'Toque em Fotos em lote.',c:1},{a:'#cd-imp-corpo',tx:'Escolha as fotos. Cada uma vai para o produto de nome parecido, e você confere um resumo antes.'}]},
    link_cardapio:{t:'Pegar o link da loja',k:'link endereco url compartilhar divulgar cardapio loja',p:[{pg:'cardapio',a:C('cdLinkCardapio'),tx:'Toque em Link da loja.',c:1},{a:'#cd-link-in',tx:'Este é o seu link. Copie e envie para os clientes.'}]},
    codigo_barras:{t:'Cadastrar código de barras',k:'codigo barras ean bipar leitor',p:[{pg:'cardapio',a:C('cdNovo'),tx:'Abra um produto novo, ou toque em um produto da lista.',c:1},{a:'#cd-barras',tx:'Bipe o produto ou digite o código aqui. Cada código só pode estar em um produto.'},{a:'#cd-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    oferta_nova:{t:'Criar uma oferta',k:'oferta promocao video banner destaque',p:[{pg:'cardapio',a:C('cdAbrirOfertas'),tx:'Toque em Ofertas.',c:1},{a:'#sh-ofertas button[onclick="cdOfNova([])"]',tx:'Toque em + Nova oferta.',c:1},{a:'#cd-of-nome',tx:'Dê um nome para a oferta.'},{a:'#cd-of-vbtn',tx:'Escolha o vídeo. Ele é obrigatório.'},{a:'#cd-ov-botao',tx:'Escreva o texto do botão.'},{a:'#cd-ov-acao',tx:'Escolha o que o botão faz: abre o produto, abre uma categoria ou reserva mesa.'},{a:'#cd-of-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    horario:{t:'Definir o horário',k:'horario funcionamento abre fecha fechado aberto dias',p:[{pg:'cardapio',a:C('cdHorario'),tx:'Toque em Horário.',c:1},{a:'#cd-imp-corpo',tx:'Marque os dias e preencha quando abre e quando fecha.'},{a:'button[onclick="cdHrSalvar()"]',tx:'Toque em Salvar horário. Sem salvar, o horário não vale.',s:1}]},
    entrega:{t:'Configurar entrega e frete',k:'entrega frete bairro cep regiao taxa delivery',p:[{pg:'cardapio',a:C('cdFrete'),tx:'Toque em Entrega.',c:1},{a:'#cd-imp-corpo',tx:'Crie as regiões por bairro, CEP ou rua, com o valor do frete.'},{a:'button[onclick="cdFrSalvar()"]',tx:'Toque em Salvar entrega quando terminar.',s:1}]},
    marca:{t:'Trocar logo e cores',k:'logo marca cor cores tema aparencia',p:[{pg:'cardapio',a:C('cdAparencia'),tx:'Toque em Marca e cores.',c:1},{a:'#cd-imp-corpo',tx:'Escolha as cores e envie a logo do app e a do painel.'},{a:'button[onclick="cdApSalvar()"]',tx:'Toque em Salvar quando terminar.',s:1}]},
    clube:{t:'Configurar o Clube',k:'clube assinatura plano assinante mensalidade',p:[{pg:'cardapio',a:C('clbAbrir'),tx:'Toque em Clube de assinatura.',c:1},{a:'#clb-on',tx:'Ligue o Clube aqui.'},{a:'#clb-salvar',tx:'Depois de escolher desconto e planos, toque em Salvar Clube.',s:1}]},
    mesa_nova:{t:'Criar mesas',k:'mesa nova criar cadastrar mesas lugares',p:[{pg:'mesas',a:MZ('mzNova'),tx:'Toque em + Nova mesa.',c:1},{a:'#mz-de',tx:'Número da primeira mesa.'},{a:'#mz-ate',tx:'Número da última mesa. Para criar uma só, repita o número.'},{a:'#mz-lug',tx:'Quantas pessoas cabem em cada uma.'},{a:'#mz-bt',tx:'Toque em Criar quando terminar.',s:1}]},
    mesa_qr:{t:'Imprimir QR das mesas',k:'qr code imprimir etiqueta mesa',p:[{pg:'mesas',a:MZ('mzQrTodos'),tx:'Toque em Imprimir QR de todas.',c:1},{a:'#mza4-bt',tx:'Escolha o tamanho acima e toque em Gerar e imprimir.',s:1}]},
    mesa_nfc:{t:'Gravar etiqueta NFC',k:'nfc etiqueta gravar tag aproximacao encostar',p:[{pg:'mesas',a:'#mz-lista button[onclick^="mzNfc("]',tx:'Toque em Gravar NFC na mesa e encoste a etiqueta atrás do celular. Só funciona no Chrome de Android.',o:1}]},
    reservas:{t:'Ligar as reservas',k:'reserva reservar agendar mesa',p:[{pg:'mesas',a:MZ('rvAbrir'),tx:'Toque em Reservas.',c:1},{a:'#rv-on',tx:'Ligue as reservas aqui.'},{a:'#rv-salvar',tx:'Depois de ajustar duração e antecedência, toque em Salvar.',s:1}]},
    garcons:{t:'Mesas de cada garçom',k:'garcom garcons area mesas vincular chamado setor',p:[{pg:'mesas',a:MZ('gcAbrir'),tx:'Toque em Garçons.',c:1},{a:'#cd-imp-corpo',tx:'Marque as mesas de cada garçom. Quem ficar sem mesa marcada recebe todas.'},{a:'#gc-s',tx:'Toque em Salvar quando terminar.',s:1,o:1}]},
    pagto_mesa:{t:'Pagamento na mesa e racha',k:'rachar racha dividir conta mesa pagar celular pix cartao',p:[{pg:'config',a:CFG('pgAbrir'),tx:'Toque em Formas de pagamento.',c:1},{a:'#pgt-mesa',tx:'Ligue Pagar pelo celular na mesa.'},{a:'#pgt-racha',tx:'Ligue Rachar a conta para o cliente poder dividir. Depois toque em Salvar.'}]},
    cartao_cliente:{t:'Cartão do cliente (NFC)',k:'cartao nfc credito prepago pos pago recarga cliente rfid saldo comanda',p:[{pg:'config',a:CFG('pgAbrir'),tx:'Toque em Formas de pagamento.',c:1},{a:'#pgc-pre',tx:'Ligue o cartão com crédito: o cliente recarrega e vai consumindo.'},{a:'#pgc-pos',tx:'Ou ligue o cartão para pagar no final. Depois toque em Salvar e cadastre os cartões em Clientes.'}]},
    salao:{t:'Desenhar o salão',k:'salao mapa planta desenhar 3d layout',p:[{pg:'config',a:CFG('slAbrir'),tx:'Toque em Salão.',c:1},{a:'#sl-add-mesa',tx:'Toque aqui para colocar uma mesa, e depois arraste no mapa.'},{a:'#sl-svg',tx:'Este é o mapa. Arraste as peças para o lugar certo.'},{a:'button[onclick="slSalvar()"]',tx:'Toque em Salvar salão quando terminar.',s:1}]},
    praia:{t:'Usar o tema praia',k:'praia guarda sol areia mar tema quiosque',p:[{pg:'config',a:CFG('slAbrir'),tx:'Toque em Salão.',c:1},{a:'button[onclick="slAreaPraia()"]',tx:'Toque em Praia para criar a área com areia e mar.',c:1,o:1},{a:'#sl-barea',tx:'Toque em Área e medidas.',c:1,o:1},{a:'#sl-at',tx:'Se você só atende na praia, escolha Praia aqui, na própria área, para as mesas já ficarem nela.'},{a:'button[onclick="slSalvar()"]',tx:'Toque em Salvar salão quando terminar.',s:1}]},
    atendimento:{t:'Abrir o Atendimento',k:'atendimento garcom comanda tela balcao abrir',p:[{pg:'cardapio',a:'#pg-cardapio button[onclick="planoAtendimento()"]',tx:'Este botão abre o Atendimento em outra aba.'}]},
    usuario_garcom:{t:'Cadastrar um garçom',k:'usuario acesso login senha garcom funcionario equipe criar cadastrar novo',p:[{pg:'garcons',a:'#pg-garcons button[onclick="gaNovo()"]',tx:'Toque em + Novo garçom.',c:1},{a:'#gn-nome',tx:'Preencha nome, e-mail (é o login dele), celular e uma senha com pelo menos 8 caracteres.'},{a:'#gn-bt',tx:'Toque em Cadastrar garçom. Ele entra com esse e-mail e senha e só vê o Atendimento.',s:1}]},
    garcons_vendas:{t:'Ver quanto cada garçom vendeu',k:'garcom garcons vendas vendeu relatorio ranking quanto',p:[{pg:'garcons',a:'#ga-ini',tx:'Escolha o período aqui, ou toque em Hoje, 7 dias ou Mês.'},{a:'#ga-tabela',tx:'Aqui está quanto cada garçom vendeu de conta fechada, o que ainda está em aberto e a comissão a fechar.'}]},
    garcons_comissao:{t:'Definir a comissão dos garçons',k:'comissao garcom porcentagem percentual diaria fixo regra gorjeta',p:[{pg:'garcons',a:'#ga-tipo',tx:'Escolha: porcentagem das vendas, valor fixo por dia trabalhado ou sem comissão.'},{a:'#ga-valor',tx:'Coloque a porcentagem ou o valor da diária.',o:1},{a:'#ga-regra-bt',tx:'Toque em Salvar regra. Para um garçom ganhar diferente, use o botão Regra na linha dele.',s:1}]},
    garcons_taxa:{t:'Cobrar a taxa do garçom na conta',k:'taxa servico 10% dez por cento garcom cliente paga conta acrescimo adicional gorjeta comissao',p:[{pg:'garcons',a:'#ga-serv-card .wa-sw',tx:'Ligue a chave da Taxa do garçom na conta.'},{a:'#ga-serv-pct',tx:'Coloque a porcentagem. Ex.: 10 faz um produto de R$ 10 virar R$ 10 + R$ 1 de serviço.'},{a:'#ga-serv-bt',tx:'Toque em Salvar. Vale para os próximos pedidos que os garçons lançarem, e essa taxa é a comissão deles.',s:1}]},
    garcons_fechar:{t:'Fechar a comissão do garçom',k:'fechamento fechar acerto pagar comissao garcom fluxo caixa vale',p:[{pg:'garcons',a:'#ga-ini',tx:'Escolha o período que vai fechar.'},{a:'#ga-corpo button[onclick^="gaFechar("]:not([disabled])',tx:'Toque em Fechar na linha do garçom.',c:1,o:1},{a:'#gf-ajv',tx:'Se tiver vale ou prêmio, coloque aqui. É opcional.',o:1},{a:'#gf-bt',tx:'Confira o valor e toque em Confirmar fechamento. Vira uma saída pendente no Fluxo de Caixa.',s:1,o:1}]},
    balcao:{t:'Vender no balcão sem cliente',k:'balcao sem cliente joia avulso venda direta',p:[{pg:'config',a:CFG('cdCfgClientes'),tx:'Toque em Configurações clientes.',c:1},{a:'button[data-cc="balcao"]',tx:'Toque em Balcão e caixa.',c:1},{a:'#cc-bal',tx:'Marque esta opção.'},{a:'button[onclick="cdCfgClientesSalvar()"]',tx:'Toque em Salvar. Depois, recarregue a tela de Atendimento.',s:1}]},
    garcom_livre:{t:'Garçom vender sem mesa e sem cliente',k:'garcom sem mesa sem cliente em pe visitante avulso sem joia',p:[{pg:'config',a:CFG('cdCfgClientes'),tx:'Toque em Configurações clientes.',c:1},{a:'button[data-cc="garcom"]',tx:'Toque em Garçom e comandas.',c:1},{a:'#cc-garliv',tx:'Marque "Garçom vende sem mesa e sem cliente".'},{a:'button[onclick="cdCfgClientesSalvar()"]',tx:'Toque em Salvar. Depois, recarregue a tela de Atendimento: deixe Cliente e Mesa em branco e toque em Continuar.',s:1}]},
    pedidos_mesas:{t:'Ver pedidos de mesa e balcão',k:'pedidos mesa balcao filtro preparo servido comanda',p:[{pg:'pedidos',a:'#pd-pills .pill[onclick="filtrarPedidos(\'mesas\')"]',tx:'Toque em MESAS para ver os pedidos de mesa e do balcão.',c:1}]},
    cliente_novo:{t:'Cadastrar cliente',k:'cliente cadastrar novo joia numero',p:[{pg:'clientes',a:'#pg-clientes button[onclick="clNovo()"]',tx:'Toque em + Novo cliente.',c:1},{a:'#cl-j',tx:'Número do cliente.'},{a:'#cl-n',tx:'Nome do cliente.'},{a:'#sh-cli button[onclick="clSalvar(1)"]',tx:'Toque em Cadastrar cliente quando terminar.',s:1}]},
    cliente_importar:{t:'Importar clientes por planilha',k:'clientes planilha importar excel lista modelo',p:[{pg:'clientes',a:'#pg-clientes button[onclick="clImportarAbrir()"]',tx:'Toque em Importar planilha.',c:1},{a:'#cl-arq',tx:'Escolha o arquivo preenchido: .xlsx, .xls ou .csv. Número que já existe é atualizado.'}]},
    pagamentos:{t:'Formas de pagamento',k:'pagamento pix dinheiro cartao maquininha parcelamento forma',p:[{pg:'config',a:CFG('pgAbrir'),tx:'Toque em Formas de pagamento.',c:1},{a:'#pg-pix',tx:'Ligue o que a loja aceita: Pix, dinheiro, cartão e maquininha.'},{a:'button[onclick="pgSalvar()"]',tx:'Toque em Salvar quando terminar.',s:1}]},
    checkout:{t:'Receber online pelo Asaas',k:'checkout asaas chave api receber online',p:[{pg:'config',a:CFG('cdPagamento'),tx:'Toque em Configurar checkout.',c:1},{a:'#cd-pgt-chave',tx:'Cole aqui a chave de API da conta Asaas do restaurante.',o:1},{a:'button[onclick="cdPgtSalvar()"]',tx:'Toque em Salvar e testar.',s:1,o:1}]},
    produto_video:{t:'Colocar vídeo no produto',k:'video produto filme mp4',p:[{pg:'cardapio',a:C('cdNovo'),tx:'Abra um produto novo, ou toque em um produto da lista.',c:1},{a:'#cd-pv-btn',tx:'Toque aqui para escolher o vídeo: MP4, WebM ou QuickTime, até 40 MB.'},{a:'#cd-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    produto_desconto:{t:'Dar desconto no produto',k:'desconto promocao preco de por porcentagem',p:[{pg:'cardapio',a:C('cdNovo'),tx:'Abra um produto novo, ou toque em um produto da lista.',c:1},{a:'#cd-dsc-t',tx:'Escolha porcentagem ou valor fixo e preencha o valor ao lado.'},{a:'#cd-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    produto_destaque:{t:'Destaque e preço no Clube',k:'destaque preco clube produto',p:[{pg:'cardapio',a:C('cdNovo'),tx:'Abra um produto novo, ou toque em um produto da lista.',c:1},{a:'#cd-clb',tx:'Aqui vai o preço para quem é do Clube. Vazio segue a regra do Clube.'},{a:'#cd-dsq',tx:'Marque aqui para o produto ficar em destaque.'},{a:'#cd-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    entregador_novo:{t:'Cadastrar entregador',k:'entregador motoboy motorista cadastrar novo freteiro',p:[{pg:'motoristas',a:'#pg-motoristas button[onclick="abrirNovoMotorista()"]',tx:'Toque em + Cadastrar.',c:1},{a:'#nm-nome',tx:'Nome completo do entregador.'},{a:'#nm-tel',tx:'WhatsApp com DDD. É por ele que o entregador entra no app.'},{a:'#nm-pix',tx:'Chave Pix, para poder pagar pelo painel.'},{a:'#nm-salvar-btn',tx:'Toque em Salvar quando terminar.',s:1}]},
    entregador_app:{t:'Acesso do entregador ao app',k:'entregador app acesso pin login celular senha motoboy',p:[{pg:'motoristas',a:'#mt-corpo tr[onclick]',tx:'Toque no entregador. Se a lista estiver vazia, cadastre um primeiro.',c:1},{a:'#mt-app-box',tx:'Aqui você cria o acesso ao app, reenvia as boas-vindas ou reseta o PIN.'}]},
    entregador_valor:{t:'Quanto o entregador ganha',k:'valor entregador frete regiao area cep pagar pacote ganha',p:[{pg:'config',a:CFG('abrirAreas'),tx:'Toque em Áreas de entrega.',c:1},{a:'#ar-nome',tx:'Crie a região e o valor pago por pacote entregue. O preço fixo na ficha do entregador vale antes deste.'}]},
    fechamento:{t:'Fechar a conta com o entregador',k:'fechar fechamento acerto repasse pagar entregador motoboy conta ciclo',p:[{pg:'motoristas',a:'#mt-corpo tr[onclick]',tx:'Toque no entregador. Se a lista estiver vazia, cadastre um primeiro.',c:1},{a:'#mt-corpo-sheet button[onclick*="abrirRepasseMotorista"]',tx:'Toque em Ver repasse.',c:1},{a:'#rp-ciclo-ini',tx:'Data inicial das entregas que entram no fechamento.'},{a:'#rp-ciclo-fim',tx:'Data final das entregas.'},{a:'#rp-data-pg',tx:'Dia em que você vai pagar.'},{a:'#sh-repasse button[onclick="fecharCicloMotorista()"]',tx:'Toque em Fechar ciclo. Depois, confira o total e toque em Confirmar fechamento.',s:1}]},
    veiculo_novo:{t:'Cadastrar veículo',k:'veiculo moto carro placa frota',p:[{pg:'veiculos',a:'#pg-veiculos button[onclick="veAbrirCad()"]',tx:'Toque em + Cadastrar.',c:1},{a:'#ve-placa',tx:'Digite a placa. Depois preencha os outros campos.'},{a:'#ve-salvar',tx:'Toque em Salvar quando terminar.',s:1}]},
    despachar:{t:'Mandar pedidos para o entregador',k:'lista entregas despachar enviar motoboy saida rota fila mandar',p:[{pg:'mapeamento',a:'#mp-modos [data-m="lista"]',tx:'Toque em Lista.',c:1},{a:'#mp-lista-card',tx:'Toque nos pedidos, depois no cartão do entregador.'},{a:'#mp-l-btn .btn.pri',tx:'Toque em Fechar saídas, informe o troco e confirme. Os pedidos vão para o celular do entregador.',s:1,o:1}]},
    mapa_aovivo:{t:'Acompanhar no mapa',k:'mapa acompanhar ao vivo rastrear onde esta localizacao mapeamento',p:[{pg:'mapeamento',a:'#mp-modos [data-m="mapa"]',tx:'Toque em Mapa.',c:1},{a:'#mp-map',tx:'Aqui aparecem os pedidos e os entregadores.'},{a:'#mp-vivo',tx:'Em Ao vivo, escolha todos em rota ou um entregador. Vem desligado.',o:1}]},
    pedidos_fila:{t:'Ver pedidos na fila',k:'pedidos fila aguardando saida status em rota',p:[{pg:'pedidos',a:'#pd-pills .pill:nth-child(2)',tx:'Toque em Na fila para ver os pedidos aguardando saída.',c:1}]},
    pedido_novo:{t:'Criar pedido à mão',k:'pedido novo manual criar lancar telefone buscar cliente cadastrado',p:[{pg:'pedidos',a:'#pg-pedidos .pghd .btn.pri',tx:'Toque em + Novo pedido.',c:1},{a:'#np-cli',tx:'Digite o nome, o celular ou o número do cliente e toque nele na lista: telefone e endereço se preenchem. Cliente novo: preencha telefone, rua e bairro.'},{a:'#np-total',tx:'Total do pedido.'},{a:'#sh-novo-pedido .btn.pri.wide',tx:'Toque em Colocar na fila quando terminar.',s:1}]},
    mensagens:{t:'Ver as mensagens',k:'mensagem whatsapp whats conversa chat responder assumir',p:[{pg:'mensagens',a:'#msg-q',tx:'Aqui chegam as conversas do WhatsApp. Busque pelo nome e toque na conversa para responder.'}]},
    whatsapp:{t:'Ligar o WhatsApp',k:'whatsapp ligar ativar modulo',p:[{pg:'config',a:'.cfgcard .wa-sw',tx:'Este botão liga ou desliga o WhatsApp da loja.'}]},
    recebido:{t:'Ver quanto a loja recebeu',k:'recebi recebido quanto vendas caixa entrada conciliacao saldo',p:[{pg:'financeiro',a:'#cc-bloco',tx:'Escolha o período: aqui aparecem as entradas por forma de pagamento, o recebido no app e no WhatsApp, o pago aos entregadores e o saldo.'}]},
    lancar_custo:{t:'Lançar uma conta',k:'custo despesa conta lancamento lancar saida boleto',p:[{pg:'financeiro',a:'#pg-financeiro span[onclick="abrirNovoLancamento()"]',tx:'Toque em + Novo lançamento.',c:1},{a:'#lc-valor',tx:'Preencha o valor. Escolha também o tipo, a categoria e o vencimento.'},{a:'#sh-lancamento .btn.pri',tx:'Toque em Salvar quando terminar.',s:1,o:1}]},
    ponto_coleta:{t:'Pontos de coleta',k:'ponto coleta base endereco saida loja',p:[{pg:'config',a:CFG('abrirPonto'),tx:'Toque em Pontos de coleta.',c:1},{a:'#sh-ponto',tx:'Cadastre as bases. A principal é a saída das rotas e o centro do mapa.'}]},
    trocar_senha:{t:'Trocar a senha',k:'senha trocar mudar esqueci',p:[{a:'.tb-av',tx:'Toque no seu avatar.',c:1},{a:'#menu-av-l button[onclick*="abrirTrocarSenhaPainel"]',tx:'Toque em Trocar senha.',c:1},{a:'#ts-nova',tx:'Digite a senha nova, com pelo menos 8 caracteres, e confirme.'}]},
    impressoras:{t:'Instalar a impressora ou o Atendimento',k:'impressora imprimir impressao cozinha instalador etiqueta aplicativo aplicativos baixar programa atendimento balcao sem internet',p:[{pg:'config',a:CFG('impAbrir'),tx:'Toque em Aplicativos.',c:1},{a:'#cd-imp-corpo',tx:'Escolha Impressora (para os pedidos saírem na cozinha, no bar e no caixa) ou Atendimento (para o computador do balcão, que funciona sem internet). Baixe e abra o arquivo uma vez nesse computador.'}]}
  };
  var API=function(){ return DELTADIS_API+'/painel/live-ajuda'; };
  /* (171) guia de recurso fora do plano não abre: vira sugestão de upgrade */
  var GUIA_REC={"oferta_nova":"ofertas","produto_video":"ofertas","clube":"clube","mesa_nova":"mesas","mesa_qr":"mesas","mesa_nfc":"mesas","reservas":"reservas","garcons":"mesas","pagto_mesa":"mesa_pagto","salao":"mesas","praia":"mesas","atendimento":"atendimento","usuario_garcom":"atendimento","garcons_vendas":"mesas","garcons_comissao":"mesas","garcons_fechar":"mesas","garcons_taxa":"mesas","balcao":"atendimento","cliente_novo":"clientes","cliente_importar":"clientes","pagamentos":"pagamento","checkout":"pagamento","entrega":"delivery","entregador_novo":"entregadores","entregador_app":"entregadores","entregador_valor":"entregadores","fechamento":"entregadores","veiculo_novo":"veiculos","despachar":"mapa","mapa_aovivo":"mapa","recebido":"financeiro","lancar_custo":"financeiro","impressoras":"impressoras"};
  function btUpgrade(u){ var b=document.createElement('button'); b.type='button'; b.className='aj-mostra'; b.textContent='⬆ Quero '+(u.plano?'o plano '+u.plano:'fazer upgrade'); b.onclick=function(){ planoPedirUpgrade(u.recurso,b); }; return b; }
  var CSS='#aj-fab{position:fixed;right:18px;bottom:18px;z-index:70;width:86px;height:86px;border:0;background:none;padding:0;cursor:pointer;filter:drop-shadow(0 8px 16px rgba(0,0,0,.28));transition:transform .2s}#aj-fab:hover{transform:scale(1.07)}#aj-fab .aj-lv{width:86px}'
    +'#aj-dica{position:fixed;right:106px;bottom:48px;z-index:70;background:var(--s1,#fff);color:inherit;font-size:13px;font-weight:700;padding:9px 12px;border-radius:14px 14px 3px 14px;box-shadow:0 8px 24px rgba(0,0,0,.2);cursor:pointer;animation:ajEntra .4s ease-out}'
    +'#aj-chat{position:fixed;right:18px;bottom:18px;z-index:99970;width:380px;max-width:calc(100vw - 24px);height:560px;max-height:calc(100vh - 36px);background:var(--s1,#fff);border-radius:20px;box-shadow:0 18px 60px rgba(0,0,0,.35);display:none;flex-direction:column;overflow:hidden;animation:ajEntra .25s ease-out}#aj-chat.on{display:flex}'
    +'#aj-chat .h{display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--grad,#FF5A00);color:#fff}#aj-chat .h .m{position:relative;width:48px;height:48px;flex:none}#aj-chat .h .m .aj-lv{width:48px}#aj-chat .h b{display:block;font-size:15px}#aj-chat .h small{font-size:12px;opacity:.9}#aj-chat .h button{margin-left:auto;background:rgba(255,255,255,.22);border:0;color:#fff;width:34px;height:34px;border-radius:50%;font-size:16px;cursor:pointer;flex:none}'
    +'#aj-ms{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--bg,#f6f6f7)}.aj-b{max-width:88%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.45;word-break:break-word}.aj-b.u{align-self:flex-end;background:var(--grad,#FF5A00);color:#fff;border-bottom-right-radius:4px}.aj-b.a{align-self:flex-start;background:var(--s1,#fff);border:1px solid var(--border,#e3e3e7);border-bottom-left-radius:4px}'
    +'.aj-mostra{display:block;width:100%;margin-top:9px;padding:9px 10px;border:0;border-radius:10px;background:var(--grad,#FF5A00);color:#fff;font-weight:800;font-size:13.5px;cursor:pointer}.aj-ch{display:flex;flex-wrap:wrap;gap:6px}.aj-ch button{border:1px solid var(--border,#e3e3e7);background:var(--s1,#fff);color:inherit;border-radius:999px;padding:7px 11px;font-size:12.5px;font-weight:700;cursor:pointer}'
    +'.aj-dig{display:flex;gap:4px;padding:3px 0}.aj-dig i{width:7px;height:7px;border-radius:50%;background:#9a9aa3;animation:ajDig 1.1s infinite}.aj-dig i:nth-child(2){animation-delay:.15s}.aj-dig i:nth-child(3){animation-delay:.3s}'
    +'#aj-f{display:flex;gap:8px;padding:10px;border-top:1px solid var(--border,#e3e3e7);background:var(--s1,#fff)}#aj-t{flex:1;min-width:0;resize:none;border:1px solid var(--border2,#d9d9de);border-radius:12px;padding:10px;font:inherit;font-size:16px;height:44px;background:transparent;color:inherit}#aj-f button{width:44px;height:44px;border:0;border-radius:12px;background:var(--grad,#FF5A00);color:#fff;font-size:18px;cursor:pointer;flex:none}'
    +'#aj-ring{position:fixed;z-index:99985;border-radius:12px;pointer-events:none;box-shadow:0 0 0 3px var(--grad,#FF5A00),0 0 0 9999px rgba(10,10,14,.58);animation:ajPulsa 1.5s ease-in-out infinite;transition:left .18s,top .18s,width .18s,height .18s}'
    +'#aj-bal{position:fixed;z-index:99995;width:310px;max-width:calc(100vw - 24px);background:var(--s1,#fff);color:inherit;border-radius:16px;padding:14px;box-shadow:0 14px 44px rgba(0,0,0,.4);font-size:14.5px;line-height:1.45}#aj-bal .n{font-size:11.5px;font-weight:800;color:var(--muted,#8e8e93);margin-bottom:4px}#aj-bal .ac{display:flex;gap:8px;justify-content:flex-end;margin-top:11px}#aj-bal button{border:0;border-radius:10px;padding:9px 13px;font-weight:800;font-size:13px;cursor:pointer}#aj-bal .s{background:var(--s2,#efeff2);color:inherit}#aj-bal .p{background:var(--grad,#FF5A00);color:#fff}'
    +'@keyframes ajEntra{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}@keyframes ajDig{0%,60%,100%{transform:none;opacity:.5}30%{transform:translateY(-4px);opacity:1}}@keyframes ajPulsa{50%{box-shadow:0 0 0 7px var(--grad,#FF5A00),0 0 0 9999px rgba(10,10,14,.58)}}'
    +'@media (max-width:859px){#aj-fab{bottom:70px;right:6px;width:58px;height:58px}#aj-fab .aj-lv{width:58px}#aj-dica{right:68px;bottom:86px}#aj-chat{right:0;left:0;bottom:0;width:100%;max-width:none;height:82vh;border-radius:20px 20px 0 0}}';
  /* fone de atendente desenhado no próprio personagem, para acompanhar quando ele se mexe.
     A cabeça laranja vai de -96 a 96: as conchas ficam nas laterais de fora, o arco passa por cima (atrás da antena) e o microfone desce pela parte laranja, abaixo da tela. */
  function poeFone(inst){
    var sv=inst.raiz.querySelector('.live-corpo svg'); if(!sv||sv.querySelector('.aj-fone')) return; sv.style.overflow='visible';
    var NS='http://www.w3.org/2000/svg', arco=document.createElementNS(NS,'g'), frente=document.createElementNS(NS,'g'), ant=sv.querySelector('.lv-antena');
    arco.setAttribute('class','aj-fone'); arco.innerHTML='<path d="M-108,-14 C-108,-118 108,-118 108,-14" fill="none" stroke="#2a2a32" stroke-width="9" stroke-linecap="round"/>'; sv.insertBefore(arco,ant);
    frente.setAttribute('class','aj-fone'); frente.innerHTML='<rect x="-118" y="-26" width="24" height="54" rx="11" fill="#2a2a32"/><rect x="94" y="-26" width="24" height="54" rx="11" fill="#2a2a32"/><rect x="-113" y="-16" width="6" height="34" rx="3" fill="#4a4a56"/><rect x="107" y="-16" width="6" height="34" rx="3" fill="#4a4a56"/><path d="M106,28 C106,60 84,67 50,67" fill="none" stroke="#2a2a32" stroke-width="5.5" stroke-linecap="round"/><rect x="33" y="60" width="22" height="13" rx="6.5" fill="#2a2a32"/>'; sv.appendChild(frente);
  }
  var A={live:null,liveTopo:null,hist:[],aberto:false,busy:false,g:null,i:0,el:null,t:0,tk:0};
  function $(i){ return document.getElementById(i); }
  function e(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function norm(s){ return String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,''); }
  function grava(){ try{ sessionStorage.setItem('aj_hist',JSON.stringify(A.hist.slice(-30))); }catch(x){} }
  /* sem a IA, ainda acha o guia mais parecido */
  function busca(q){ var ws=norm(q).split(/[^a-z0-9]+/).filter(function(w){ return w.length>2; }), m=null, ms=0; Object.keys(GUIAS).forEach(function(id){ var g=GUIAS[id], tx=norm(g.t+' '+g.k), s=0; ws.forEach(function(w){ if(tx.indexOf(w)>=0) s++; }); if(s>ms){ ms=s; m=id; } }); return m; }
  function bola(m){ var d=document.createElement('div'); d.className='aj-b '+(m.r==='user'?'u':'a'); d.innerHTML=e(m.t).replace(/\s+(\d{1,2})\.\s/g,'\n$1. ').replace(/\n/g,'<br>');   /* cada passo numerado em uma linha */ if(m.g&&GUIAS[m.g]){ var b=document.createElement('button'); b.type='button'; b.className='aj-mostra'; b.textContent='👉 Me mostra na tela'; b.onclick=function(){ iniciar(m.g); }; d.appendChild(b); var mod=MODELOS[m.g]; if(mod){ var bx=document.createElement('button'); bx.type='button'; bx.className='aj-mostra'; bx.textContent='⬇ Baixar planilha modelo'; bx.onclick=mod; d.insertBefore(bx,b); } } if(m.up&&typeof DD_USER!=='undefined'&&DD_USER&&DD_USER.perfil==='dono') d.appendChild(btUpgrade(m.up)); if(m.acao&&m.acao.tipo==='cadastrar_garcons'&&(m.acao.garcons||[]).length) d.appendChild(cartaoGarcons(m)); if(m.acao&&m.acao.tipo==='cadastrar_mesas'&&(m.acao.mesas||[]).length) d.appendChild(cartaoMesas(m)); return d; }
  /* (234) o Live montou a lista de mesas: nada é criado até tocar em Cadastrar; mesa que já existe não duplica */
  function mesaTx(x){ return x.de===x.ate?'Mesa '+x.de:'Mesas '+x.de+' a '+x.ate+' ('+x.n+')'; }
  function cartaoMesas(m){
    var c=document.createElement('div'); c.style.cssText='margin-top:9px;border:1px solid var(--border,#e3e3e7);border-radius:12px;padding:8px 10px;background:var(--bg,#f6f6f7)';
    var l=m.acao.mesas, h='', tot=0; l.forEach(function(x){ tot+=x.n||1; });
    if(m.feito){
      m.feito.forEach(function(r){ h+='<div style="padding:5px 0;border-bottom:1px solid var(--border,#e3e3e7);font-size:13px">'+(r.ok?'✅ <b>'+e(r.tx)+'</b>'+(r.novas<r.total?' <span style="color:var(--muted,#8e8e93)">· '+r.novas+' nova'+(r.novas===1?'':'s')+', '+(r.total-r.novas)+' já existia'+(r.total-r.novas===1?'':'m')+'</span>':''):'⚠ <b>'+e(r.tx)+'</b><br><span style="color:#B91C1C">'+e(r.erro)+'</span>')+'</div>'; });
      c.innerHTML=h+'<div style="font-size:12px;color:var(--muted,#8e8e93);margin-top:6px">Elas já aparecem em Mesas. Para o QR ou a etiqueta NFC de cada mesa, é lá também.</div>'; return c;
    }
    l.forEach(function(x){ h+='<div style="padding:5px 0;border-bottom:1px solid var(--border,#e3e3e7);font-size:13px"><b>'+e(mesaTx(x))+'</b>'+(x.lugares?' <span style="color:var(--muted,#8e8e93)">· '+x.lugares+' lugares</span>':'')+'</div>'; });
    c.innerHTML=h;
    var b=document.createElement('button'); b.type='button'; b.className='aj-mostra'; b.textContent='✅ Cadastrar '+tot+(tot===1?' mesa':' mesas');
    b.onclick=function(){ if(b.disabled) return; b.disabled=true; b.textContent='Cadastrando…'; var res=[], k=0;
      (function prox(){
        if(k>=l.length){ m.feito=res; grava(); pinta(); try{ if(typeof PAG!=='undefined'&&PAG==='mesas'&&typeof mzCarregar==='function') mzCarregar(); }catch(x){} return; }
        var x=l[k++];
        fetch(DELTADIS_API+'/painel/atend-mesas-salvar',{method:'POST',headers:cdHdr(),body:JSON.stringify({de:x.de,ate:x.ate,lugares:x.lugares||0})}).then(function(r){ return r.json().catch(function(){ return {ok:false}; }); })
          .then(function(d){ res.push(d&&d.ok?{ok:1,tx:mesaTx(x),novas:Number(d.novas)||0,total:Number(d.total)||x.n||1}:{ok:0,tx:mesaTx(x),erro:(d&&d.mensagem)||'Não cadastrou.'}); prox(); })
          .catch(function(){ res.push({ok:0,tx:mesaTx(x),erro:'Sem conexão.'}); prox(); });
      })();
    };
    c.appendChild(b); return c;
  }
  /* (233) o Live montou a lista de garçons: nada é criado até tocar em Cadastrar. Cada um ganha uma senha inicial, que aparece aqui para repassar */
  function senhaNova(){ var r=new Uint32Array(1); crypto.getRandomValues(r); return String(10000000+(r[0]%90000000)); }   /* (247) segurança: senha aleatória de 8 números para cada garçom (antes 12345678 para todos); aparece no cartão para repassar */
  function cartaoGarcons(m){
    var c=document.createElement('div'); c.style.cssText='margin-top:9px;border:1px solid var(--border,#e3e3e7);border-radius:12px;padding:8px 10px;background:var(--bg,#f6f6f7)';
    var l=m.acao.garcons, h='';
    if(m.feito){
      m.feito.forEach(function(r){ h+='<div style="padding:5px 0;border-bottom:1px solid var(--border,#e3e3e7);font-size:13px">'+(r.ok?'✅ <b>'+e(r.nome)+'</b>'+(r.ja?' <span style="font-size:11.5px;color:var(--muted,#8e8e93)">(já cadastrado)</span>':'')+'<br><span style="color:var(--muted,#8e8e93)">'+e(r.email)+(r.senha?' · senha: </span><b style="font-family:monospace;font-size:14px">'+e(r.senha)+'</b>':' · senha não mudou</span>'):'⚠ <b>'+e(r.nome)+'</b> ('+e(r.email)+')<br><span style="color:#B91C1C">'+e(r.erro)+'</span>')+'</div>'; });
      if(m.grupoMsg) h+='<div style="padding:6px 0;font-size:13px;font-weight:700;color:'+(m.grupoOk?'#15803D':'#B91C1C')+'">'+e(m.grupoMsg)+'</div>';
      c.innerHTML=h+'<div style="font-size:12px;color:var(--muted,#8e8e93);margin-top:6px">Passe o e-mail e a senha para cada garçom. Ele entra em livefood.tec.br/atendimento.html e pode trocar a senha depois.</div>';
      var ok=m.feito.filter(function(r){ return r.ok; });
      if(ok.length){ var bc=document.createElement('button'); bc.type='button'; bc.className='aj-mostra'; bc.textContent='📋 Copiar e-mails e senhas'; bc.onclick=function(){ var tx=ok.map(function(r){ return r.nome+' — '+r.email+(r.senha?' — senha: '+r.senha:''); }).join('\n'); try{ navigator.clipboard.writeText(tx).then(function(){ bc.textContent='Copiado ✓'; }); }catch(x){} }; c.appendChild(bc); }
      return c;
    }
    l.forEach(function(g){ h+='<div style="padding:5px 0;border-bottom:1px solid var(--border,#e3e3e7);font-size:13px"><b>'+e(g.nome)+'</b><br><span style="color:var(--muted,#8e8e93)">'+e(g.email)+(g.telefone?' · '+e(g.telefone):'')+'</span></div>'; });
    /* (486) grupo e senha pedidos pelo dono no chat */
    if(m.acao.grupo||m.acao.senha) h+='<div style="padding:6px 0 0;font-size:12.5px;color:var(--muted,#8e8e93)">'+(m.acao.grupo?'Grupo: <b style="color:var(--text,#1c1c1e)">'+e(m.acao.grupo)+'</b>':'')+(m.acao.grupo&&m.acao.senha?' · ':'')+(m.acao.senha?'Senha de todos: <b style="font-family:monospace;color:var(--text,#1c1c1e)">'+e(m.acao.senha)+'</b>':'')+'<br>Quem já está cadastrado não duplica'+(m.acao.grupo?': entra no grupo':'')+(m.acao.senha?(m.acao.grupo?' e':':')+' fica com essa senha':'')+'.</div>';
    if(m.acao.fora&&m.acao.fora.length) h+='<div style="padding:6px 0 0;font-size:12.5px;font-weight:700;color:#B45309">⚠ '+(m.acao.fora.length===1?'Este nome da sua mensagem não entrou':'Estes nomes da sua mensagem não entraram')+' na lista: '+e(m.acao.fora.join(', '))+'. Confira antes de cadastrar; se faltou, mande de novo.</div>';
    c.innerHTML=h;
    var b=document.createElement('button'); b.type='button'; b.className='aj-mostra'; b.textContent='✅ Cadastrar '+l.length+(l.length===1?' garçom':' garçons');
    b.onclick=function(){ if(b.disabled) return; b.disabled=true; b.textContent='Cadastrando…'; var res=[], k=0, ids=[], snP=String(m.acao.senha||''), grN=String(m.acao.grupo||'').trim(), ja={}, jaN={};
      /* (487) mesmo nome e mesmo final de e-mail de um garçom da loja = a mesma pessoa (o e-mail montado pode ter mudado de um pedido para outro) */
      function nmK(n,em){ return norm(n).replace(/[^a-z0-9]+/g,' ').trim()+'|'+String(em||'').toLowerCase().split('@')[1]; }
      function jsn(r){ return r.json().catch(function(){ return {ok:false}; }); }
      function fecha(){ m.feito=res; grava(); pinta(); try{ if(typeof PAG!=='undefined'&&PAG==='garcons'){ if(typeof gaCarregar==='function') gaCarregar(); if(typeof gaGrpCarrega==='function') gaGrpCarrega(); } }catch(x){} }
      /* (486) grupo: acha pelo nome (sem acento, com ou sem s no fim) ou cria; junta os garçons da lista sem tirar ninguém */
      function grupo(){
        if(!grN||!ids.length){ fecha(); return; }
        var nk=function(s){ return norm(s).replace(/[^a-z0-9]+/g,' ').trim().replace(/s\b/g,''); };
        fetch(DELTADIS_API+'/painel/atend-garcons',{headers:cdHdr()}).then(jsn).then(function(d){
          if(!d||!d.ok||d.grupos===undefined) throw 0;
          var gs=(d.grupos||[]).map(function(x){ return {id:x.id,nome:x.nome,uids:(x.uids||[]).slice(),livre:x.livre?1:0,lanc:x.lanc?1:0}; }), a=nk(grN), g=null;   /* (488) mantém a marca sem cliente */
          gs.forEach(function(x){ if(!g&&nk(x.nome)===a) g=x; }); if(!g) gs.forEach(function(x){ var n=nk(x.nome); if(!g&&n&&a&&(n.indexOf(a)>=0||a.indexOf(n)>=0)) g=x; });
          if(!g){ g={id:Math.random().toString(36).slice(2,10),nome:grN.slice(0,30),uids:[]}; gs.push(g); }
          ids.forEach(function(u){ if(g.uids.indexOf(u)<0) g.uids.push(u); });
          return fetch(DELTADIS_API+'/painel/atend-grupos-gar',{method:'POST',headers:cdHdr(),body:JSON.stringify({grupos:gs})}).then(jsn).then(function(s){ if(!s||!s.ok) throw 0; m.grupoOk=1; m.grupoMsg='Grupo '+g.nome+': '+ids.length+(ids.length===1?' garçom colocado.':' garçons colocados.'); });
        }).catch(function(){ m.grupoOk=0; m.grupoMsg='Os garçons foram cadastrados, mas não consegui colocar no grupo '+grN+'. Coloque em Garçons > Editar grupos.'; }).then(fecha);
      }
      function prox(){
        if(k>=l.length){ grupo(); return; }
        var g=l[k++], sn=snP||senhaNova(), ex=ja[String(g.email).toLowerCase()]||jaN[nmK(g.nome,g.email)]; if(ex&&ex.usado) ex=null; if(ex){ ex.usado=1; g={nome:g.nome,email:ex.email,telefone:g.telefone}; }
        if(ex){   /* já é garçom desta loja: não duplica; troca a senha só se o dono pediu uma */
          if(ex.perfil!=='garcom'){ res.push({ok:0,nome:g.nome,email:g.email,erro:'Esse e-mail já é de outro usuário do painel.'}); prox(); return; }
          ids.push(ex.id);
          if(!snP){ res.push({ok:1,ja:1,nome:ex.nome||g.nome,email:g.email,senha:''}); prox(); return; }
          fetch(DELTADIS_API+'/usuarios/'+encodeURIComponent(ex.id),{method:'PATCH',headers:cdHdr(),body:JSON.stringify({senha:snP})}).then(jsn)
            .then(function(d){ res.push(d&&d.ok?{ok:1,ja:1,nome:ex.nome||g.nome,email:g.email,senha:snP}:{ok:0,nome:g.nome,email:g.email,erro:(d&&d.mensagem)||'Não trocou a senha.'}); prox(); })
            .catch(function(){ res.push({ok:0,nome:g.nome,email:g.email,erro:'Sem conexão.'}); prox(); });
          return;
        }
        fetch(DELTADIS_API+'/usuarios',{method:'POST',headers:cdHdr(),body:JSON.stringify({nome:g.nome,email:g.email,telefone:g.telefone||'',senha:sn,perfil:'garcom'})}).then(jsn)
          .then(function(d){ if(d&&d.ok&&d.usuario&&d.usuario.id) ids.push(d.usuario.id); res.push(d&&d.ok?{ok:1,nome:g.nome,email:g.email,senha:sn}:{ok:0,nome:g.nome,email:g.email,erro:(d&&d.mensagem)||'Não cadastrou.'}); prox(); })
          .catch(function(){ res.push({ok:0,nome:g.nome,email:g.email,erro:'Sem conexão.'}); prox(); });
      }
      fetch(DELTADIS_API+'/usuarios',{headers:cdHdr()}).then(jsn).then(function(d){ ((d&&d.usuarios)||[]).forEach(function(u){ if(!u.email) return; ja[String(u.email).toLowerCase()]=u; if(u.perfil==='garcom'){ var kn=nmK(u.nome,u.email); jaN[kn]=jaN[kn]===undefined?u:null; } }); }).catch(function(){}).then(prox);
    };
    c.appendChild(b); return c;
  }
  /* planilhas modelo: baixa direto pelo chat, com as mesmas funções do painel */
  var MODELOS={importar_planilha:function(){ cdBaixarModelo(); },cliente_importar:function(){ clModelo(); }};
  function pinta(){
    var b=$('aj-ms'); if(!b) return; b.innerHTML=''; bola0(b); A.hist.forEach(function(m){ b.appendChild(bola(m)); }); b.scrollTop=b.scrollHeight;
  }
  function bola0(b){
    b.appendChild(bola({r:'assistant',t:'Oi! Eu sou o Live 😊 Me pergunte qualquer coisa do sistema. Eu explico o passo a passo e mostro onde tocar.'}));
    if(A.hist.length) return; var c=document.createElement('div'); c.className='aj-ch';
    ['Como crio um produto?','Como faço uma oferta?','Como gravo a etiqueta NFC?','Como instalo a impressora?','Como defino o horário?'].forEach(function(t){ var x=document.createElement('button'); x.type='button'; x.textContent=t; x.onclick=function(){ pergunta(t); }; c.appendChild(x); }); b.appendChild(c);
  }
  function pergunta(q){
    q=String(q||'').trim().slice(0,6000); if(!q||A.busy) return; var ant=A.hist.slice(-6).map(function(m){ return {r:m.r,t:m.t}; });
    A.hist.push({r:'user',t:q}); grava(); pinta(); A.busy=true;
    var dg=document.createElement('div'); dg.className='aj-b a'; dg.innerHTML='<div class="aj-dig"><i></i><i></i><i></i></div>'; $('aj-ms').appendChild(dg); $('aj-ms').scrollTop=1e6;
    try{ if(A.liveTopo) A.liveTopo.pensando(true); }catch(x){}
    var fim=function(m){ A.busy=false; A.hist.push(m); grava(); pinta(); try{ if(A.liveTopo){ A.liveTopo.pensando(false); A.liveTopo.expressao('feliz'); } }catch(x){} };
    fetch(API(),{method:'POST',headers:cdHdr(),body:JSON.stringify({pergunta:q,historico:ant,tela:(typeof PAG!=='undefined'?PAG:''),celular:innerWidth<860,perfil:(typeof DD_USER!=='undefined'&&DD_USER&&DD_USER.perfil)||''})}).then(function(r){ return r.json(); }).then(function(d){
      if(d&&d.ok&&d.resposta){ fim({r:'assistant',t:d.resposta,g:d.guia&&d.guia!=='nenhum'?d.guia:'',up:d.up||null,acao:(d.acao&&(d.acao.tipo==='cadastrar_garcons'||d.acao.tipo==='cadastrar_mesas'))?d.acao:null}); return; }
      throw new Error((d&&d.mensagem)||'');
    }).catch(function(er){ var g=busca(q); fim({r:'assistant',t:(er&&er.message?er.message+' ':'Não consegui responder agora. ')+(g?'Mas acho que este guia ajuda: '+GUIAS[g].t+'.':'Tente de novo em instantes.'),g:g||''}); });
  }
  function abreChat(on){ A.aberto=on; var c=$('aj-chat'); if(!c) return; c.classList.toggle('on',on); var d=$('aj-dica'); if(d) d.remove(); if(on){ pinta(); liveTopo(); if(innerWidth>=860) setTimeout(function(){ var t=$('aj-t'); if(t) t.focus(); },60); } }
  function liveTopo(){ if(A.liveTopo||!window.LiveMascote) return; try{ var m=$('aj-ml'); m.innerHTML=''; A.liveTopo=LiveMascote.criar(m,{sombra:false,rotulo:'Live'}); A.liveTopo.raiz.classList.add('aj-lv'); poeFone(A.liveTopo); }catch(x){} }
  function monta(){
    if($('aj-fab')) return; var st=document.createElement('style'); st.textContent=CSS; document.head.appendChild(st);
    try{ A.hist=JSON.parse(sessionStorage.getItem('aj_hist')||'[]')||[]; }catch(x){ A.hist=[]; }
    var f=document.createElement('button'); f.id='aj-fab'; f.type='button'; f.setAttribute('aria-label','Tirar dúvida com o Live'); f.onclick=function(){ abreChat(true); }; document.body.appendChild(f);
    var c=document.createElement('div'); c.id='aj-chat'; c.setAttribute('role','dialog'); c.setAttribute('aria-label','Ajuda do Live');
    c.innerHTML='<div class="h"><div class="m"><div id="aj-ml"></div></div><div><b>Live</b><small>Seu atendente do sistema</small></div><button type="button" aria-label="Fechar" id="aj-x">✕</button></div><div id="aj-ms" aria-live="polite"></div><form id="aj-f"><textarea id="aj-t" rows="1" maxlength="6000" placeholder="Digite sua dúvida…" aria-label="Sua dúvida"></textarea><button type="submit" aria-label="Enviar">➤</button></form>';
    document.body.appendChild(c); $('aj-x').onclick=function(){ abreChat(false); };
    var env=function(ev){ if(ev) ev.preventDefault(); var t=$('aj-t'), q=t.value; t.value=''; pergunta(q); };
    $('aj-f').onsubmit=env; $('aj-t').onkeydown=function(ev){ if(ev.key==='Enter'&&!ev.shiftKey) env(ev); };
    try{ if(!sessionStorage.getItem('aj_dica')){ sessionStorage.setItem('aj_dica','1'); var d=document.createElement('div'); d.id='aj-dica'; d.textContent='Dúvida? Fale comigo 👋'; d.onclick=function(){ abreChat(true); }; document.body.appendChild(d); setTimeout(function(){ if(d.parentNode) d.remove(); },7000); } }catch(x){}
    mpLiveCarregar(function(){ try{ if(A.live) return; A.live=LiveMascote.criar(f,{sombra:true,rotulo:'Live, seu atendente'}); A.live.raiz.classList.add('aj-lv'); poeFone(A.live); A.live.gesto('boas_vindas').then(function(){ if(A.live) A.live.seguirMouse(true); }); setInterval(function(){ if(A.live&&!A.aberto&&!A.g&&!document.hidden) A.live.gesto(Math.random()<.5?'acenar':'piscadinha'); },45000); }catch(x){} });
  }
  /* ── guia na tela ── */
  function visivel(x){ if(!x) return false; var r=x.getBoundingClientRect(), s=getComputedStyle(x); return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'; }
  function sai(){ clearInterval(A.t); A.tk++; A.g=null; A.el=null; ['aj-ring','aj-bal'].forEach(function(i){ var x=$(i); if(x) x.remove(); }); document.removeEventListener('click',aoClique,true); document.removeEventListener('keydown',aoTecla,true); }
  function aoTecla(ev){ if(ev.key==='Escape'&&A.g){ ev.stopPropagation(); sai(); } }
  function aoClique(ev){ var p=A.g&&A.g.p[A.i]; if(!p||!A.el||!(p.c||p.s)||!A.el.contains(ev.target)) return; var tk=A.tk; setTimeout(function(){ if(tk!==A.tk) return; if(p.s) conclui(); else passo(A.i+1); },300); }
  function balao(html,bts){ var b=$('aj-bal'); if(!b){ b=document.createElement('div'); b.id='aj-bal'; b.setAttribute('role','status'); document.body.appendChild(b); } b.innerHTML=html+'<div class="ac"></div>'; var ac=b.querySelector('.ac'); bts.forEach(function(x){ var k=document.createElement('button'); k.type='button'; k.className=x[2]||'s'; k.textContent=x[0]; k.onclick=function(ev){ ev.stopPropagation(); x[1](); }; ac.appendChild(k); });   /* sem isso, o toque aqui fecha o menu do avatar */ return b; }
  function posiciona(){
    var x=A.el, ring=$('aj-ring'), b=$('aj-bal'); if(!x||!ring||!b) return; if(!visivel(x)){ ring.style.opacity=0; return; } ring.style.opacity=1;
    var r=x.getBoundingClientRect(), P=6; ring.style.left=(r.left-P)+'px'; ring.style.top=(r.top-P)+'px'; ring.style.width=(r.width+P*2)+'px'; ring.style.height=(r.height+P*2)+'px';
    var bh=b.offsetHeight, bw=b.offsetWidth, top; if(r.bottom+bh+18<innerHeight) top=r.bottom+14; else if(r.top-bh-18>0) top=r.top-bh-14; else top=innerHeight-bh-12;
    b.style.top=Math.max(8,top)+'px'; b.style.left=Math.max(12,Math.min(innerWidth-bw-12,r.left+r.width/2-bw/2))+'px';
  }
  function conclui(){ sai(); try{ if(A.live){ A.live.expressao('animado'); A.live.icone('check',1400); setTimeout(function(){ if(A.live) A.live.expressao('feliz'); },1500); } }catch(x){} }
  function semAlvo(p){
    var r=$('aj-ring'); if(r) r.remove(); A.el=null; clearInterval(A.t);
    var b=balao('<div>Não encontrei esta parte na sua tela agora.</div><div style="margin-top:6px;font-size:13px;color:var(--muted,#8e8e93)">'+e(p.tx)+'</div>',[['Sair',sai],['Pular',function(){ passo(A.i+1); },'p']]); b.style.left='50%'; b.style.top='50%'; b.style.transform='translate(-50%,-50%)';
  }
  function passo(i){
    var g=A.g; if(!g) return; if(i>=g.p.length){ conclui(); return; } A.i=i; var tk=++A.tk, p=g.p[i], ini=Date.now(); clearInterval(A.t); A.el=null; var b0=$('aj-bal'); if(b0) b0.style.transform='';
    if(p.pg&&typeof PAG!=='undefined'&&PAG!==p.pg) ir(p.pg);
    (function espera(){
      if(tk!==A.tk) return; var x=document.querySelector(p.a);
      if(!visivel(x)){ if(Date.now()-ini<(p.o?2200:6000)){ setTimeout(espera,120); return; } if(p.o){ passo(i+1); return; } semAlvo(p); return; }
      A.el=x; try{ x.scrollIntoView({block:'center',inline:'nearest'}); }catch(er){}
      var ring=$('aj-ring'); if(!ring){ ring=document.createElement('div'); ring.id='aj-ring'; document.body.appendChild(ring); }
      var ult=i>=g.p.length-1, bts=[['Sair',sai]];
      if(p.s) bts.push(['Entendi',conclui,'p']); else if(p.c) bts.push(['Abrir para mim',function(){ x.click(); },'p']); else bts.push([ult?'Concluir':'Próximo',function(){ passo(i+1); },'p']);
      balao('<div class="n">'+e(g.t)+' · '+(i+1)+' de '+g.p.length+'</div><div>'+e(p.tx)+'</div>',bts); posiciona(); clearInterval(A.t); A.t=setInterval(posiciona,150);
    })();
  }
  function iniciar(id){
    var g=GUIAS[id]; if(!g) return;
    var rc=GUIA_REC[id]; if(rc&&typeof temRec==='function'&&!temRec(rc)){ A.hist.push({r:'assistant',t:(REC_NOME[rc]||'Este recurso')+' não faz parte do seu plano.'+(PLANO.libera&&PLANO.libera[rc]?' Está disponível no plano '+PLANO.libera[rc]+'.':''),up:{recurso:rc,plano:(PLANO.libera&&PLANO.libera[rc])||''}}); grava(); abreChat(true); return; }
    sai(); abreChat(false); var pg=g.p[0].pg;
    if(pg&&typeof pagOk==='function'&&!pagOk(pg)){ A.hist.push({r:'assistant',t:'Essa tela só o dono da conta acessa. Peça para o dono fazer este passo, ou entre com o acesso dele.'}); grava(); abreChat(true); return; }
    try{ fecharTudo(); }catch(x){} var s=$('sl-tela'); if(s&&s.style.display!=='none'&&s.innerHTML) try{ slFecha(); }catch(x){}
    A.g=g; document.addEventListener('click',aoClique,true); document.addEventListener('keydown',aoTecla,true); passo(0);
  }
  /* aparece depois do login */
  function espera(){ var ap=$('app'); if(ap&&getComputedStyle(ap).display!=='none'&&typeof DD_TOKEN!=='undefined'&&DD_TOKEN){ monta(); return; } setTimeout(espera,800); }
  window.LiveAjuda={poeFone:poeFone,guias:GUIAS,iniciar:iniciar,sair:sai,abrir:function(){ abreChat(true); },perguntar:pergunta,busca:busca};
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',espera); else espera();
})();
