/**
 * 设置页葡萄牙语文案；键集与 zh 完全一致。
 */
import type { Key } from './zh.ts';

export const pt: Record<Key, string> = {
  nav: 'Configuração do pet',
  intro: 'Gerencie vários pets: cada um tem tamanho e posição próprios (aplicado na hora após salvar).',
  // 卡片标题与卡片级说明；说明统一进问号气泡。
  petCardTitle: 'Pet',
  avatarLabel: 'Avatar',
  avatarHint:
    'A imagem pequena exibida ao lado das mensagens deste pet no painel de conversa. Sem envio, usa-se o logotipo padrão do plugin; o envio vale na hora e substitui o anterior, sem clicar em "Salvar".',
  avatarUpload: 'Enviar avatar',
  avatarChange: 'Trocar',
  avatarUploading: 'Enviando…',
  avatarUploaded: 'Avatar atualizado',
  petCardHint:
    'Ajustes por pet: nome / tamanho / exibição / posição / deslocamentos / os quatro interruptores. Clique em "Salvar" no fim para aplicar na hora.',
  globalTitle: 'Interruptores globais',
  globalHint:
    'Compartilhados por todos os pets (um pet pack pode sobrescrevê-los no arquivo do próprio tipo). Estes interruptores só mudam o estado local e são gravados na configuração do usuário ao "Salvar" (nunca na hora); as notificações do sistema são relidas logo após salvar, sem recarregar a página.',
  cornerHint: 'Em qual canto da tela o pet fica (no desktop, conforme a área de trabalho de cada monitor).',
  marginXHint: 'Distância horizontal até o canto escolhido (px); qualquer número.',
  marginYHint: 'Distância vertical até o canto escolhido (px); qualquer número.',
  // 「/」命令菜单的行标题（图标由 app.ts 经 command-faces.ts 补上）。
  'cmd.chat': 'Conversa',
  'cmd.pet': 'Pet',
  'cmd.balance': 'Saldo',
  'shortcut.open': 'Abrir o chat do pet',
  'shortcut.chat': 'Abrir a janela de chat',
  'shortcut.hear': 'Entrada de voz',
  'shortcut.capture': 'Captura de tela para o chat',
  shortcutCardTitle: 'Atalhos',
  shortcutCardHint: 'Ao expandir há dois grupos: atalhos do pet e atalhos globais.',
  shortcutRowChat: 'Abrir chat',
  shortcutRowHold: 'Segurar para falar',
  shortcutRowHear: 'Entrada de voz',
  shortcutRowCapture: 'Captura de tela',
  shortcutRowPaste: 'Colar imagem',
  shortcutRowTodo: 'Tarefas',
  shortcutRowNote: 'Notas',
  shortcutRowSleep: 'Dormir / acordar',
  shortcutRowDisplay: 'Posição de exibição',
  shortcutRowSidebar: 'Abrir chat lateral',
  shortcutGroupPet: 'Atalhos do pet',
  shortcutGroupPetHint:
    'Na web basta passar o ponteiro sobre o pet. Na janela do desktop, clique no pet primeiro para ele receber o foco do teclado.',
  shortcutGroupGlobal: 'Atalhos globais',
  shortcutGroupGlobalHint:
    'São distribuídos pelo DSH na web e na janela do desktop; mudam em Configurações → Geral → Atalhos.',
  petsLabel: 'Pets',
  add: 'Adicionar pet',
  remove: 'Remover',
  confirmRemove: 'Excluir o pet "{id}"?',
  confirmTitle: 'Confirmar ação',
  cancel: 'Cancelar',
  ok: 'Entendi',
  atLeastOne: 'Mantenha pelo menos um pet.',
  emptyPets: 'Nenhum pet ainda — clique em "Adicionar pet" para criar.',
  sizeLabel: 'Tamanho (largura px)',
  sizeHint: 'A altura é automática = largura × 9/16.',
  sizePercentLabel: 'Largura máx. da tela (%)',
  sizePercentHint:
    'Quanto da largura da tela o pet pode ocupar: 100 = nunca mais largo que uma tela (igual ao px em janelas largas); 30–40 deixa bem menor no celular sem mudar o desktop. Calculado uma vez ao carregar; recarregue após redimensionar.',
  nameLabel: 'Nome',
  nameHint:
    'Nome exibido ao passar o mouse e incluído na persona da IA ("seu nome é X"). Pode repetir; vazio usa o id do pet.',
  personaLabel: 'Persona (opcional)',
  personaHint:
    'Vale só para este pet. Vazio = segue a persona da entrada — o texto cinza na caixa é exatamente isso. O system enviado ao modelo = este texto + uma linha "seu nome é <nome>" anexada automaticamente + o contexto de hora atual, então não repita o nome nem a data aqui.',
  personaCount: '{n} caracteres',
  balanceEnabled: 'Saldo',
  balanceEnabledHint:
    'Quando ativado, este pet toca a animação de saldo e mostra o balão; o saldo é atualizado em segundo plano por temporizador (30 min por padrão). Desligado = sem atualização automática; o clique direito continua funcionando.',
  whisperEnabled: 'Sussurro',
  whisperEnabledHint:
    'Quando ativado, este pet gera uma frase com IA periodicamente e toca a animação de sussurro (persona = o campo abaixo; 5 min por padrão); desligado também para o falar dormindo.',
  workStatusEnabled: 'Status de trabalho',
  workStatusEnabledHint:
    'Quando ativado, este pet segue o estado de trabalho do DSH: pensando / trabalhando / aguardando confirmação / concluído / erro trocam a animação e mostram balões (o pool fica na configuração de topo; apenas escuta, sem chamar o modelo).',
  fixedEnabled: 'Fixar no lugar',
  fixedEnabledHint:
    'Quando ativado, a cadeia aleatória não gira nem afasta mais este pet — só tocam as ações de espera no lugar. Escolhas pelo menu de contexto, gatilhos da API e animações de saldo / sussurro / status de trabalho não são afetadas.',
  displayLabel: 'Exibição',
  displayHint: 'web = só no navegador / desktop = só no desktop / both = nos dois / none = em nenhum',
  'display.web': 'Só no navegador',
  'display.desktop': 'Só no desktop',
  'display.both': 'Nos dois',
  'display.none': 'Em nenhum',
  cornerLabel: 'Posição',
  'corner.top-left': 'Canto superior esquerdo',
  'corner.top-right': 'Canto superior direito',
  'corner.bottom-left': 'Canto inferior esquerdo',
  'corner.bottom-right': 'Canto inferior direito',
  marginX: 'Deslocamento horizontal',
  marginY: 'Deslocamento vertical',
  save: 'Salvar',
  saveHotkey: 'Ctrl+S / Cmd+S',
  sync: 'Sincronizar',
  confirmSync:
    'Sincronizar? Isso sobrescreve a configuração do usuário com a configuração padrão incluída no projeto (todos os campos + comentários); as personalizações atuais serão perdidas.',
  corruptTitle: 'A configuração do usuário está corrompida — não salva',
  corruptConfirm: 'Salvar mesmo assim',
  corruptBody:
    'Não foi possível ler a configuração do usuário (conteúdo corrompido, não é JSON/JSONC válido): {path}. Salvar agora recria o arquivo a partir da lista branca — tudo o que está nele hoje (animações / física / memes etc.) será perdido. Cancelar = não mexe no arquivo (corrija e salve de novo); Confirmar = salva mesmo assim (descarta o conteúdo atual do arquivo).',
  syncHint:
    '"Sincronizar" grava a configuração padrão incluída no projeto (com comentários e todos os campos avançados) no arquivo do usuário, sobrescrevendo suas personalizações; depois disso o arquivo já pode ser editado direto. Dois avisos: (1) uma vez criado, o arquivo é uma camada de sobrescrita explícita — mudanças nos padrões do projeto não passam a valer sozinhas (só sincronizando de novo ou apagando o arquivo); (2) clicar em "Salvar" nesta página reescreve o arquivo pela lista branca — os valores são mantidos, os comentários são removidos.',
  configMeta: 'Configuração avançada (arquivos)',
  configMetaHint:
    'A configuração do usuário pode sobrescrever a lista de pets / pools de animação / pesos — recarregue ou reinicie para aplicar: no navegador atualize a página, no desktop clique com o botão direito no pet → "Recarregar configuração" (recria todas as janelas de pet do desktop); a configuração padrão é a referência completa.',
  defaultConfig: 'Configuração padrão (somente leitura, referência completa)',
  userConfig: 'Configuração do usuário (sobrescritas personalizadas)',
  todosFile: 'Dados de tarefas (texto, prazo e estado de conclusão; apagar equivale a limpar tudo)',
  notesFile:
    'Dados de notas (título, texto, categoria, estado de fixado/arquivado e tarefa vinculada; apagar equivale a limpar tudo)',
  animationDir: 'Pasta de animações (adicione ou personalize animações aqui)',
  memesDir: 'Pasta de memes (adicione ou personalize imagens aqui)',
  logFile: 'Arquivo de log (para diagnóstico; pode ser limpo)',
  logFileNote:
    'O app desktop do DSH não tem console, então todo log de execução do plugin (inicialização, travamentos e reinícios do pet, erros e avisos) vai para este único arquivo — anexe-o ao relatar um problema. Limite de 1 MB por arquivo; ao encher, só os 512 KB mais recentes são mantidos.',
  saved: 'Salvo — os pets atualizaram na hora.',
  loadError: 'Falha ao carregar a configuração',
  saveError:
    'Falha ao salvar a configuração. Verifique a conexão com o servidor, a permissão de escrita na pasta de configuração e o log do servidor.',
  saveInvalid: 'Falha ao salvar a configuração: conteúdo inválido. Revise os valores e tente de novo.',
  syncError:
    'Falha ao sincronizar a configuração. Verifique a conexão com o servidor e a permissão de escrita na pasta de configuração.',
  loading: 'Carregando configuração…',
  retry: 'Tentar de novo',
  invalid: 'Revise os valores: o tamanho precisa ser positivo; as margens podem ser qualquer número.',
  busy: 'Salvando…',
  extraPetsHint:
    'Mais {n} tipo(s) vêm de arquivos na pasta pet/ (<nome>-config.json + <nome>-animation/). Troque para eles na linha "Tipos" acima; salvar grava no config de cada pacote, nunca no main-config.jsonc.',
  kindLabel: 'Tipos',
  kindMain: 'Embutido',
  lastOfKind:
    '"{entry}" tem só este pet — excluí-lo remove o tipo inteiro. Para remover de vez, apague os arquivos do pet pack.',
  savePartial:
    'Os pets principais foram salvos, mas {names} não pôde ser gravado: verifique se o config do pacote é válido e se a pasta permite escrita.',
  notifyToggle: 'Notificações do sistema',
  notifyToggleHint:
    'Avisos do sistema (canto inferior direito do desktop) para fim de conversa, falhas, pedidos de permissão e perguntas. Por padrão, só enquanto esta janela está sem foco.',
  notifyWhenFocusedToggle: 'Avisar também em foco',
  notifyWhenFocusedToggleHint:
    'Mostra avisos e lê o status do trabalho também quando esta página está visível e a janela está em foco. Desligado por padrão — ligue se não quiser perder conclusões e erros enquanto olha a janela.',
  nameTooltipToggle: 'Nome ao passar o mouse',
  nameTooltipToggleHint:
    'Mostra o nome quando o ponteiro passa sobre o pet (substitui a dica nativa). Desligado = só o pet: área de clique, arrasto e menu de contexto continuam iguais, e o nome acessível (aria-label) é mantido. Vale para o navegador e para a janela do desktop.',
  automationSilentToggle: 'Silenciar tarefas agendadas',
  automationSilentToggleHint:
    'As rodadas iniciadas por tarefas agendadas ficam totalmente silenciosas: sem estado de trabalho, sem voz e sem notificações. Suas próprias mensagens não são afetadas. Desativado por padrão.',
  clickSoundToggle: 'Som de clique',
  clickSoundToggleHint:
    'Toca o som de clique embutido (assets/sound/click-duck.wav, volume 0.5) quando o pet é clicado; cliques repetidos em até 100ms tocam uma vez só, então vários pets não empilham som. Desligue para silêncio total. Gravado na configuração do usuário junto com o "Salvar".',
  whisperImageToggle: 'Imagens no sussurro',
  whisperImageToggleHint:
    'Anexa um meme aleatório do pool a cada sussurro (o mapeamento de imagens fica no campo de topo memes). Tokens: o sussurro já chama o modelo a cada ciclo, então a imagem só acrescenta o nome + a descrição daquele meme (~100 caracteres / ~60 tokens) ao mesmo pedido — desprezível.',
  chatImageToggle: 'Imagens na conversa',
  chatImageToggleHint:
    'Deixa a IA escolher um meme do pool conforme o contexto atual (opcional; o mapeamento fica no campo de topo memes). Tokens: cada mensagem leva o catálogo inteiro — hoje ~1,1 mil caracteres (~650 tokens, cerca de 11x o caso do sussurro) e cresce com o número de imagens; desligado, não acrescenta nada.',
  chatAnimationToggle: 'Ações na conversa',
  chatAnimationToggleHint:
    'Quando ligado, o pedido de conversa leva a lista de animações que podem ser encenadas (todas as ações de animations.categories): se o modelo considerar que a frase realmente encena uma delas, o pet a executa na hora; caso contrário responde só com texto. Tokens: cada mensagem leva a lista inteira; desligado não acrescenta nada. Valor padrão global para todos os pets (um pet pack pode substituí-lo no próprio arquivo de configuração).',
  confineToggle: 'Fixar na tela atual',
  confineToggleHint:
    'Vários monitores: quando ligado, o pet fica dentro da tela em que está — um pet arremessado quica só na tela onde foi solto (as emendas entre telas viram paredes, ele não voa para a tela vizinha), e o passeio autônomo só anda dentro da tela atual (o passo que cruzaria a emenda é cancelado). Desligado, ele cruza telas normalmente. Só afeta o modo desktop — o overlay do navegador já fica dentro da viewport.',
  trayToggle: 'Bandeja do sistema',
  trayToggleHint:
    'Mostra um ícone na área de notificação (barra de menus no macOS) quando o modo desktop inicia. Ele lista todos os pets da configuração e alterna a exibição de cada um — inclusive os que estão fora do desktop agora e não têm janela para clicar com o botão direito. Sem ele, para trazer um pet de volta ao desktop é preciso abrir o navegador (a página de configuração, ou clicar com o botão direito no pet na web). O Windows já esconde ícones de terceiros na gaveta "ícones ocultos". Só afeta o modo desktop.',
  hideOnFullscreenToggle: 'Ocultar em tela cheia',
  hideOnFullscreenToggleHint:
    'No modo desktop, oculta todas as janelas dos pets enquanto a janela em primeiro plano estiver realmente em tela cheia (uma janela maximizada normal não conta, pois com a barra de tarefas auto-ocultável as janelas maximizadas também preenchem a tela inteira), e as mostra de novo ao voltar a uma janela normal ou à área de trabalho — assim jogos e vídeos em tela cheia não são atrapalhados. A área de trabalho do sistema, a barra de tarefas e as janelas dos próprios pets não contam como apps em tela cheia. Desligue para mantê-los sempre visíveis. A detecção é suportada por enquanto só no modo desktop do Windows; outras plataformas mantêm o comportamento anterior.',
  voiceTitle: 'Voz',
  voiceHint:
    'Quatro interruptores e uma voz: cada tipo de fala tem o próprio interruptor e nenhum depende de outro. Tudo desligado por padrão; gravado na configuração do usuário ao "Salvar" (nunca na hora).',
  voiceEnabled: 'Falar sussurros manuais',
  voiceEnabledHint:
    'Fala os sussurros disparados pelo menu de contexto ou por um comando de barra, e também as respostas da conversa. O botão de alto-falante do painel de conversa fala uma única frase assim que você o aperta. Só decide se sai som: balões, memória da conversa e pop-ups de notificação do sistema não mudam; falha na síntese só gera log e nunca interrompe a conversa.',
  voiceWhisperEnabled: 'Falar sussurros',
  voiceWhisperEnabledHint:
    'Fala o sussurro gerado periodicamente. Desligado por padrão — sussurros são narração de fundo e não devem fazer barulho sem pedir.',
  voiceTodoEnabled: 'Falar lembretes de tarefas',
  voiceTodoEnabledHint:
    'Fala o lembrete quando uma tarefa vence (o balão continua aparecendo; isto só decide se fala). Desligado por padrão.',
  voiceNotifyEnabled: 'Falar estado de trabalho',
  voiceNotifyEnabledHint:
    'Fala uma frase configurada de estado de trabalho quando uma tarefa termina, falha ou aguarda sua confirmação. Como as notificações do sistema, só fala enquanto você não está nesta página (outro aplicativo, sem foco, minimizado) — sem interromper enquanto você olha para a tela. Só a frase configurada é falada, nunca o detalhe da tarefa. Desligado por padrão.',
  voiceNameLabel: 'Voz',
  voiceNameHint: 'Qual voz lê o texto. As vozes vêm da implementação de síntese; mais aparecem ao instalar outra.',
  memoryTitle: 'Memória de longo prazo',
  memoryHint:
    'Qual implementação de memória atende o chat. O endereço e o token abaixo pertencem ao PowerContext e ficam ocultos nas outras.',
  memoryProviderLabel: 'Memória de longo prazo',
  memoryProviderHint:
    'Qual implementação de memória as conversas usam. A integrada carrega apenas a janela recente; mais opções aparecem quando um plugin de memória de terceiros é instalado. O id escolhido vai para a configuração e, se não existir, volta para a integrada com um registro no log.',
  powercontextEndpointLabel: 'Endereço do PowerContext',
  powercontextEndpointHint: 'Endereço raiz do seu servidor PowerContext local, por exemplo http://127.0.0.1:8000.',
  powercontextTokenLabel: 'Token de acesso',
  powercontextTokenHint:
    'Deixe vazio quando o servidor roda sem autenticação. O token fica só na configuração local e nunca vai para os logs.',
  optimizeQuery: 'Otimização de consulta',
  optimizeQueryHint:
    'Ativado, um modelo reescreve sua frase como consulta de busca e anexa os dois últimos turnos para resolver referências. Desativado por padrão: referências costumam apontar para o que acabou de ser dito, e esses turnos já estão no histórico.',
  balanceTitle: 'Saldo',
  balanceHint: 'Qual provedor consulta o saldo; por padrão segue o provedor de conversa atual.',
  balanceProviderLabel: 'Provedor do saldo',
  balanceProviderHint:
    'Qual provedor consulta o saldo. Por padrão segue o provedor de conversa e reutiliza a chave salva dele; ao escolher um específico, usa a chave salva desse provedor. As opções vêm dos provedores registrados, então só aparecem mais com plugins de saldo de terceiros.',
  balanceProviderFollow: 'Seguir o provedor de conversa',
  speechProviderLabel: 'Reconhecimento de voz',
  speechProviderHint:
    'Qual implementação transcreve a gravação. Mais de uma opção aparece apenas com o plugin de entrada de voz instalado; a escolha é salva e um provedor ausente falha em vez de trocar sozinho.',
  voiceVolumeLabel: 'Volume',
  voiceVolumeHint:
    'Volume de reprodução em decimal 0–1: 1 é o volume máximo (100%) e 0 silencia. Altera apenas a intensidade e não sintetiza o áudio de novo, então ajustá-lo não custa nada extra. Os quatro tipos de fala compartilham este mesmo volume.',
  menuTitle: 'Menu de contexto',
  menuHint:
    'Apenas o primeiro nível: um clique oculta e outro adiciona de volta no fim; arraste a alça ⠿ para ordenar. Pools de ações e imagens soltas não mudam.',
  menuSummary: '{n} ativos',
  menuShown: 'Mostrados',
  menuHidden: 'Ocultos',
  menuReset: 'Restaurar',
  menuDesktop: 'Desktop',
  menuGrip: 'Arrastar para ordenar',
  environmentTitle: 'Ambiente e localização',
  environmentHint: 'Qual cidade é usada para a previsão do tempo. As alterações são gravadas com «Salvar».',
  environmentCityLabel: 'Cidade',
  environmentCityHint: 'Informe um nome de cidade — forma curta ou oficial completa.',
  environmentCityPlaceholder: 'Vazio = automático',
  environmentDetect: 'Detectar',
  environmentDetected: 'Preenchido: {city}',
  environmentDetectFailed: 'Falha na detecção — informe a cidade manualmente',
  cardReset: 'Restaurar padrões',
  confirmReset:
    'Restaurar padrões? Os campos deste cartão voltarão aos padrões incluídos e serão salvos imediatamente; suas alterações neste cartão serão perdidas.',
  physicsTitle: 'Física (sensação de arrastar e arremessar)',
  physicsHint:
    'Padrão global, compartilhado por todos os pets (um pet pack pode sobrescrever no arquivo do próprio tipo); gravado na configuração do usuário ao "Salvar" (nunca na hora). No navegador vale na hora; no desktop vale quando o "Salvar" recarrega as janelas do pet.',
  mobileTitle: 'Efeitos no celular',
  mobileHint:
    'Só fazem sentido no navegador do celular: a vibração precisa de motor, os dois interruptores de movimento precisam de sensores de inclinação/aceleração, e os sensores exigem HTTPS ou localhost.',
  'physics.gravity': 'Gravidade',
  'physics.gravityHint': 'px/s² — quanto maior, mais rápido cai; 0 = sem gravidade (voa em linha reta para sempre)',
  'physics.restitution': 'Restituição',
  'physics.restitutionHint':
    '0–1, velocidade mantida ao quicar na parede ou no chão (1 = totalmente elástico, 0 = para na hora)',
  'physics.groundFriction': 'Atrito de contato',
  'physics.groundFrictionHint':
    'por segundo, perda de velocidade ao longo de qualquer superfície (parede, chão, teto); 0 = gelo em todas',
  'physics.throwPower': 'Força de arremesso',
  'physics.throwPowerHint':
    '> 0, multiplicador geral da mola que segue o cursor e da velocidade de saída (1 = padrão; maior = mais colado ao cursor e arremessos mais fortes)',
  physicsCeilingBounce: 'Quicar no teto',
  physicsCeilingBounceHint:
    'Desligado, o arremesso pode sair pelo topo da tela (a gravidade ainda traz o pet de volta)',
  physicsPetCollision: 'Colisão entre pets',
  physicsPetCollisionHint: 'Um pet em voo quica nos outros com conservação de momento (massa ∝ tamanho²)',
  physicsImpactAnim: 'Animação de impacto',
  physicsImpactAnimHint:
    'Ao bater na borda da tela ou da janela, ou em outro pet, reproduz uma animação aleatória de animations.impacts (a que está a tocar não é interrompida)',
  physicsDragSpring: 'Seguir com mola',
  physicsDragSpringHint:
    'Ligado (padrão): uma mola sobreamortecida segue o ponteiro, o pet fica um pouco atrás e o toque é suave. Desligado: seguir rígido em tempo real, o pet gruda no cursor. A força de arremesso não muda.',
  physicsFlightTilt: 'Inclinação no voo',
  physicsFlightTiltHint:
    'Ligado (padrão): o corpo inclina na direção da velocidade e volta a ficar ereto ao pousar ou parar. Desligado: o corpo fica sempre ereto. Só a postura muda, não a trajetória.',
  physicsHaptic: 'Vibração ao colidir',
  physicsHapticHint:
    'Uma vibração por impacto (paredes, chão, teto, outros pets). Funciona no Chrome/Edge; não no iOS nem em navegadores WebView como o Via. O modo Não perturbe bloqueia o vibrador.',
  physicsTilt: 'Gravidade por inclinação',
  physicsTiltHint:
    'Incline o celular e a gravidade acompanha (magnitude = o valor acima); com gravidade em 0 a inclinação não faz nada. Requer HTTPS/localhost.',
  physicsShake: 'Sacudir para arremessar',
  physicsShakeHint:
    'Sacuda para arremessar o pet na direção do gesto; a força acompanha o throwPower. Independe da gravidade, então funciona com gravidade 0. Requer HTTPS/localhost.',
  invalidPhysics:
    'Revise os valores de física: gravidade / atrito com o chão ≥ 0, restituição 0–1, força de arremesso > 0.',
  fontTitle: 'Aparência e fonte',
  fontHint:
    'A família vale para todo texto que hoje usa a fonte candy: balão do pet, dica ao passar o mouse, janela de conversa, popup de pontuação. O tamanho vale só para o balão do pet e a dica (as janelas de conversa e de pontuação mantêm o próprio tamanho). Padrão global, compartilhado por todos os pets (um pet pack pode sobrescrever no arquivo do próprio tipo); gravado na configuração do usuário ao "Salvar" — na hora no navegador, e no desktop quando o "Salvar" recarrega as janelas do pet.',
  fontFamilyLabel: 'Fonte',
  fontFamilyHint:
    '"Candy (embutida)" vem com o plugin; as demais são fontes do sistema. Se faltar na máquina, cai para a próxima da pilha (nunca fica em branco nem dá erro).',
  fontSizeLabel: 'Tamanho da fonte (px)',
  fontSizeHint:
    'Tamanho do texto do balão; a dica e as linhas menores dentro do balão escalam na proporção. Faixa 4–200.',
  notePanelScaleLabel: 'Tamanho do painel de notas',
  notePanelScaleHint:
    'Afeta apenas o tamanho do painel de notas: compacto / padrão / amplo mudam o tamanho do painel (mais linhas visíveis); o tamanho do texto continua seguindo a fonte acima. Balões e a lista de tarefas não mudam.',
  'notePanelScale.compact': 'Compacto',
  'notePanelScale.standard': 'Padrão',
  'notePanelScale.loose': 'Amplo',
  fontFollowToggle: 'Escalar a fonte com o tamanho do pet',
  fontFollowToggleHint:
    'Ligado (padrão): a fonte cresce com o pet — com 462 px de largura fica exatamente no tamanho definido acima. Desligado: o tamanho fica fixo, independente do pet.',
  invalidFont:
    'Revise as configurações de fonte: a família precisa estar na lista e o tamanho precisa ser um número entre 4 e 200.',
  'font.candy': 'Candy (embutida)',
  'font.yahei': 'Microsoft YaHei / PingFang',
  'font.youyuan': 'YouYuan',
  'font.kaiti': 'KaiTi',
  'font.simsun': 'SimSun',
  'font.comic': 'Comic Sans MS',
  'font.system': 'Padrão do sistema',
  modelTitle: 'Conversa e modelos',
  modelHint:
    'Qual modelo o sussurro e a conversa usam, e quanta história cada pedido de conversa carrega. "Seguir a conversa atual" usa o modelo da conversa em que você está (padrão). Padrão global: vale para todos os pets, e um pet pack pode sobrescrever no arquivo do próprio tipo. As opções vêm da mesma fonte do seletor de modelos do DSH, servidas pelo host em tempo real.',
  modelFollow: 'Seguir a conversa atual',
  modelSearch: 'Buscar modelos…',
  modelEmpty: 'Nenhum modelo corresponde.',
  modelNoModels: 'Nenhum modelo disponível.',
  modelLoading: 'Atualizando a lista de modelos…',
  modelTriggerAria: 'Escolher modelo, atual {model}',
  modelUnknown: ' (configuração atual, fora da lista)',
  modelNone: 'Este provedor não tem modelos disponíveis',
  whisperModelLabel: 'Modelo do sussurro',
  chatModelLabel: 'Modelo da conversa',
  modelFieldHint:
    '"Seguir a conversa atual" usa o modelo da conversa; se um modelo escolhido falhar, o plugin volta ao modelo da conversa e tenta mais uma vez.',
  invalidModel:
    'Revise as configurações de modelo: escolha provedor e modelo, ou deixe os dois vazios (seguir a conversa atual).',
  modelCatalogFailed:
    'Falha ao carregar a lista de modelos (atualize a página para tentar de novo); os valores atuais são mantidos como estão.',
  chatMemory: 'Rodadas de histórico',
  chatMemoryHint:
    'Quantas rodadas recentes cada pedido de conversa carrega (1 rodada = 1 pergunta + 1 resposta; 0 = sem histórico, cada mensagem começa do zero). A memória em si guarda tudo — isto só decide quanto entra no contexto: mais memória, mais tokens. Padrão global, compartilhado por todos os pets (um pet pack pode sobrescrever no arquivo do próprio tipo).',
  invalidChatMemory: 'Revise as rodadas de histórico: precisa ser um número ≥ 0.',
  chatImageLimit: 'Limite de imagens na conversa',
  chatImageLimitHint:
    'Quantos memes no máximo são listados ao modelo na conversa ("primeiros N" = os N primeiros da configuração, então mova para o começo os que quer enviar). A lista inteira vai em cada mensagem e os tokens crescem linearmente com a quantidade, então lista longa é gasto puro; limitar aos N primeiros faz o modelo escolher só entre eles. 0 = sem limite (envia tudo). Padrão embutido 10. Padrão global, compartilhado por todos os pets (um pet pack pode sobrescrever no arquivo do próprio tipo). Só afeta a conversa — o sussurro leva só o meme sorteado.',
  invalidChatImageLimit: 'Revise o limite de imagens na conversa: precisa ser um número ≥ 0 (0 = sem limite).',
  invalidNotePanelScale:
    'O tamanho do painel de notas precisa ser um número positivo (0,8–1,5; valores fora do intervalo são limitados).',
  notifyTest: 'Testar notificação',
  notifyTestOk: 'Notificação de teste enviada — veja o canto inferior direito do desktop.',
  notifyDenyUnsupported: 'Este ambiente não suporta notificações do sistema (sem API Notification no navegador).',
  notifyDenyBlocked: 'A permissão de notificação está marcada como bloqueada pelo navegador.',
  notifyDenyRejected: 'Você escolheu "Bloquear" na janela de permissão.',
  notifyDenyError: 'Erro ao pedir permissão',
  notifyGuide:
    'Como liberar: clique no 🔒/ⓘ ao lado da barra de endereços → "Configurações do site" → "Notificações" → mude para "Permitir", atualize a página e tente de novo.',
  storageTitle: 'Desinstalação e armazenamento',
  storageHint:
    'Todos os lugares em que o plugin grava arquivos. Apagar caches não atrapalha (são baixados ou recriados sozinhos); apagar "dados do usuário do plugin" perde a configuração e a memória da conversa.',
  'storage.userData':
    'Dados do usuário do plugin: configuração personalizada main-config.jsonc, memória da conversa memory.json, animações personalizadas main-animation/, pets de arquivo pet/',
  'storage.electron':
    'Runtime Electron usado pelo pet do desktop (grande; é baixado de novo automaticamente na próxima vez que o modo desktop iniciar)',
  'storage.desktopCache':
    'Cache das janelas do pet e cache de escala do monitor principal (pode apagar; é recriado sozinho)',
  'storage.electronCache':
    'Cache de download do instalador do Electron (pode apagar; é baixado de novo quando preciso)',
  'storage.package': 'O plugin em si (gerenciado pelo DSH — remova com o comando abaixo em vez de apagar na mão)',
  storageMissing: ' (ainda não criado)',
  uninstallTitle: 'Como desinstalar',
  uninstallStep1:
    '1. Feche o DSH primeiro (o pet do desktop fecha junto); não apague os arquivos acima com o pet em execução.',
  uninstallStep2: '2. Remova o plugin em si (no terminal; isto também o tira da camada de bundle do profile):',
  uninstallStep3:
    '3. Apague os locais acima conforme a necessidade: caches não fazem falta; apagar "dados do usuário do plugin" perde a configuração e a memória da conversa (faça backup do main-config.jsonc antes, se quiser manter).',
  motionTitle: 'Frequência de ações',
  motionHint:
    'Quatro campos: espera / giro / movimento são editáveis; a ação aleatória é calculada (100 − as outras três). Padrão global para todos os pets; um pet pack pode sobrescrevê-lo no arquivo do tipo.',
  'motion.idle': 'Em espera',
  'motion.turn': 'Giro',
  'motion.move': 'Movimento',
  'motion.action': 'Ação aleatória',
  uninstallCmd: 'dsh plugin --profile {profile} remove dsh-pet',
};
