// Reglas de uso de Crix: casilla al registrarse y aceptación obligatoria para las cuentas que todavía no las aceptaron.
(function () {
  const VERSION = 6;   // igual que RULES_VERSION en rules.js
  window.CRIX_RULES_VERSION = VERSION;   // el registro (index.html) manda esta versión
  // Textos propios por idioma (la ventana lleva .no-i18n para que Crix no la vuelva a traducir).
  const TEXT = {
 "es": {
  "title": "Reglas de uso de Crix",
  "no": "No se permite:",
  "items": [
   "Nada ilegal, incluido promoverlo o violar derechos de otros.",
   "Contenido sexual con menores o que los ponga en riesgo. Aclaración: la sátira que se burla de la pedofilia o la critica, o que pone a niños en situaciones grotescas o absurdas (al estilo South Park), no cuenta como contenido sexual de menores, siempre que no los sexualice con intención erótica ni muestre actos sexuales con menores. La desnudez no sexual de personajes menores dibujados o ficticios (caricatura, sátira o contenido educativo) tampoco cuenta; la desnudez de menores reales o realistas (fotos, video o IA realista) no se permite. Llamarlo «sátira» no justifica el contenido erótico.",
   "Imágenes íntimas sin consentimiento, reales o falsas. Aclaración: las caricaturas o parodias claramente exageradas de figuras públicas, incluso con desnudez o situaciones íntimas absurdas (como hace South Park), están permitidas porque no pueden confundirse con una imagen real. No se permiten las imágenes realistas o deepfakes, ni las de personas privadas.",
   "Terrorismo, violencia extrema o contenido que busque causar daño. Aclaración: esto solo se prohíbe si es real (terrorismo real, violencia real, amenazas o incitación contra personas reales, propaganda o instrucciones para cometer ataques reales). La violencia, el terrorismo y el humor negro en ficción, juegos, dibujos o sátira, que claramente no incitan a nada real, están permitidos.",
   "Odio o acoso contra personas o grupos por raza, origen, religión, género, orientación sexual, discapacidad, edad u otra característica protegida. El contexto importa: satirizar o criticar el odio para denunciarlo está permitido, incluso usando estereotipos del grupo o chistes ofensivos, siempre que sean parte de la sátira y el blanco sea el agresor; si el blanco es el grupo o una persona, no. Aclaración: el humor absurdo, la sátira o el contenido educativo que trate temas, use palabras o muestre estereotipos sobre un grupo, aunque resulten ofensivos, no se considera odio, a menos que promueva el odio, el acoso, la violencia o la discriminación contra ese grupo o sus integrantes. La parodia de una celebridad o figura pública, por más ofensiva que sea, no se considera odio mientras no incite a la violencia real contra esa persona.",
   "Estafas, engaños dañinos, suplantación o logins falsos.",
   "Virus o código malicioso.",
   "Copiar obras o marcas sin permiso. La parodia legal no cuenta como infracción de derechos de autor: parodiar está permitido.",
   "Vender drogas, armas, falsificaciones u otros productos ilegales, o apuestas ilegales. Aclaración: vender drogas o armas ficticias o del juego sí está permitido, siempre que no se use para vender algo real."
  ],
  "servers": "Tampoco se permite abusar de los servidores: atacarlos o saturarlos, saltarse límites o seguridad, hacer pruebas de vulnerabilidad sin permiso, minar criptomonedas, usarlos como proxy, VPN o túnel, hacer scraping no autorizado o crear cuentas para evadir sanciones o límites.",
  "end": "Podemos ocultar o borrar contenido y suspender cuentas que incumplan.",
  "accept": "Acepto las reglas",
  "leave": "No acepto (salir)",
  "close": "Cerrar",
  "err": "No se pudo guardar"
 },
 "en": {
  "title": "Crix usage rules",
  "no": "Not allowed:",
  "items": [
   "Anything illegal, including promoting it or violating the rights of others.",
   "Sexual content involving minors or content that endangers them. Clarification: satire that mocks or criticizes pedophilia, or that puts children in grotesque or absurd situations (South Park style), does not count as sexual content involving minors, as long as it does not sexualize them with erotic intent or show sexual acts involving minors. Non-sexual nudity of drawn or fictional minor characters (cartoon, satire or educational content) does not count either; nudity of real or realistic minors (photos, video or realistic AI) is not allowed. Calling something «satire» does not justify erotic content.",
   "Intimate images without consent, real or fake. Clarification: clearly exaggerated caricatures or parodies of public figures, even with nudity or absurd intimate situations (as South Park does), are allowed because they cannot be mistaken for a real image. Realistic images or deepfakes, and images of private individuals, are not allowed.",
   "Terrorism, extreme violence or content meant to cause harm. Clarification: this is only prohibited when it is real (real terrorism, real violence, threats or incitement against real people, propaganda or instructions for carrying out real attacks). Violence, terrorism and dark humor in fiction, games, cartoons or satire that clearly do not incite anything real are allowed.",
   "Hate or harassment against people or groups based on race, origin, religion, gender, sexual orientation, disability, age or another protected characteristic. Context matters: satirizing or criticizing hate in order to condemn it is allowed, even using stereotypes of the group or offensive jokes, as long as they are part of the satire and the target is the aggressor; if the target is the group or a person, it is not. Clarification: absurd humor, satire or educational content that deals with topics, uses words or shows stereotypes about a group, even if offensive, is not considered hate unless it promotes hatred, harassment, violence or discrimination against that group or its members. Parody of a celebrity or public figure, however offensive, is not considered hate as long as it does not incite real violence against that person.",
   "Scams, harmful deception, impersonation or fake logins.",
   "Viruses or malicious code.",
   "Copying works or trademarks without permission. Legal parody does not count as copyright infringement: parody is allowed.",
   "Selling drugs, weapons, counterfeits or other illegal products, or illegal gambling. Clarification: selling fictional or in-game drugs or weapons is allowed, as long as it is not used to sell anything real."
  ],
  "servers": "Abusing the servers is not allowed either: attacking or overloading them, bypassing limits or security, testing for vulnerabilities without permission, mining cryptocurrency, using them as a proxy, VPN or tunnel, unauthorized scraping, or creating accounts to evade bans or limits.",
  "end": "We may hide or delete content and suspend accounts that break these rules.",
  "accept": "I accept the rules",
  "leave": "I don't accept (log out)",
  "close": "Close",
  "err": "Could not save"
 },
 "pt": {
  "title": "Regras de uso do Crix",
  "no": "Não é permitido:",
  "items": [
   "Nada ilegal, incluindo promovê-lo ou violar direitos de outras pessoas.",
   "Conteúdo sexual com menores ou que os coloque em risco. Esclarecimento: a sátira que zomba da pedofilia ou a critica, ou que coloca crianças em situações grotescas ou absurdas (ao estilo South Park), não conta como conteúdo sexual com menores, desde que não as sexualize com intenção erótica nem mostre atos sexuais com menores. A nudez não sexual de personagens menores desenhados ou fictícios (desenho animado, sátira ou conteúdo educativo) também não conta; a nudez de menores reais ou realistas (fotos, vídeo ou IA realista) não é permitida. Chamar algo de «sátira» não justifica conteúdo erótico.",
   "Imagens íntimas sem consentimento, reais ou falsas. Esclarecimento: caricaturas ou paródias claramente exageradas de figuras públicas, mesmo com nudez ou situações íntimas absurdas (como faz South Park), são permitidas porque não podem ser confundidas com uma imagem real. Imagens realistas ou deepfakes, e imagens de pessoas privadas, não são permitidas.",
   "Terrorismo, violência extrema ou conteúdo que busque causar danos. Esclarecimento: isso só é proibido se for real (terrorismo real, violência real, ameaças ou incitação contra pessoas reais, propaganda ou instruções para cometer ataques reais). A violência, o terrorismo e o humor negro em ficção, jogos, desenhos ou sátira, que claramente não incitam nada real, são permitidos.",
   "Ódio ou assédio contra pessoas ou grupos por raça, origem, religião, gênero, orientação sexual, deficiência, idade ou outra característica protegida. O contexto importa: satirizar ou criticar o ódio para condená-lo é permitido, inclusive usando estereótipos do grupo ou piadas ofensivas, desde que façam parte da sátira e o alvo seja o agressor; se o alvo for o grupo ou uma pessoa, não. Esclarecimento: o humor absurdo, a sátira ou o conteúdo educativo que trate de temas, use palavras ou mostre estereótipos sobre um grupo, mesmo que ofensivos, não é considerado ódio, a menos que promova ódio, assédio, violência ou discriminação contra esse grupo ou seus integrantes. A paródia de uma celebridade ou figura pública, por mais ofensiva que seja, não é considerada ódio, desde que não incite violência real contra essa pessoa.",
   "Golpes, enganos prejudiciais, falsa identidade ou logins falsos.",
   "Vírus ou código malicioso.",
   "Copiar obras ou marcas sem permissão. A paródia legal não conta como violação de direitos autorais: parodiar é permitido.",
   "Vender drogas, armas, falsificações ou outros produtos ilegais, ou apostas ilegais. Esclarecimento: vender drogas ou armas fictícias ou do jogo é permitido, desde que não seja usado para vender algo real."
  ],
  "servers": "Também não é permitido abusar dos servidores: atacá-los ou sobrecarregá-los, contornar limites ou a segurança, testar vulnerabilidades sem permissão, minerar criptomoedas, usá-los como proxy, VPN ou túnel, fazer scraping não autorizado ou criar contas para evitar punições ou limites.",
  "end": "Podemos ocultar ou apagar conteúdo e suspender contas que descumprirem as regras.",
  "accept": "Aceito as regras",
  "leave": "Não aceito (sair)",
  "close": "Fechar",
  "err": "Não foi possível salvar"
 },
 "fr": {
  "title": "Règles d’utilisation de Crix",
  "no": "Il est interdit :",
  "items": [
   "Tout ce qui est illégal, y compris en faire la promotion ou violer les droits d’autrui.",
   "Les contenus sexuels impliquant des mineurs ou les mettant en danger. Précision : la satire qui se moque de la pédophilie ou la critique, ou qui met des enfants dans des situations grotesques ou absurdes (style South Park), ne compte pas comme contenu sexuel impliquant des mineurs, tant qu'elle ne les sexualise pas avec une intention érotique et ne montre pas d'actes sexuels avec des mineurs. La nudité non sexuelle de personnages mineurs dessinés ou fictifs (dessin animé, satire ou contenu éducatif) ne compte pas non plus ; la nudité de mineurs réels ou réalistes (photos, vidéo ou IA réaliste) n'est pas autorisée. Appeler cela « satire » ne justifie pas un contenu érotique.",
   "Les images intimes sans consentement, réelles ou fausses. Précision : les caricatures ou parodies clairement exagérées de personnalités publiques, même avec nudité ou situations intimes absurdes (comme le fait South Park), sont autorisées car elles ne peuvent pas être confondues avec une image réelle. Les images réalistes ou deepfakes, et celles de personnes privées, ne sont pas autorisées.",
   "Le terrorisme, la violence extrême ou les contenus visant à nuire. Précision : cela n'est interdit que s'il est réel (terrorisme réel, violence réelle, menaces ou incitation contre des personnes réelles, propagande ou instructions pour commettre de vrais attentats). La violence, le terrorisme et l'humour noir dans la fiction, les jeux, les dessins ou la satire, qui n'incitent clairement à rien de réel, sont autorisés.",
   "La haine ou le harcèlement envers des personnes ou des groupes en raison de leur origine, religion, genre, orientation sexuelle, handicap, âge ou autre caractéristique protégée. Le contexte compte : satiriser ou critiquer la haine pour la dénoncer est permis, même en utilisant des stéréotypes sur le groupe ou des blagues offensantes, à condition qu’ils fassent partie de la satire et que la cible soit l’agresseur ; si la cible est le groupe ou une personne, non. Précision : l’humour absurde, la satire ou le contenu éducatif qui aborde des sujets, utilise des mots ou montre des stéréotypes sur un groupe, même offensants, n’est pas considéré comme de la haine, sauf s’il promeut la haine, le harcèlement, la violence ou la discrimination envers ce groupe ou ses membres. La parodie d’une célébrité ou d’une personnalité publique, aussi offensante soit-elle, n’est pas considérée comme de la haine tant qu’elle n’incite pas à la violence réelle contre cette personne.",
   "Les arnaques, tromperies nuisibles, usurpations d’identité ou fausses pages de connexion.",
   "Les virus ou codes malveillants.",
   "La copie d’œuvres ou de marques sans autorisation. La parodie légale ne constitue pas une atteinte au droit d’auteur : parodier est permis.",
   "La vente de drogues, d’armes, de contrefaçons ou d’autres produits illégaux, et les jeux d’argent illégaux. Précision : la vente de drogues ou d’armes fictives ou propres au jeu est autorisée, à condition de ne pas servir à vendre quoi que ce soit de réel."
  ],
  "servers": "Il est aussi interdit d’abuser des serveurs : les attaquer ou les surcharger, contourner les limites ou la sécurité, tester des vulnérabilités sans autorisation, miner des cryptomonnaies, les utiliser comme proxy, VPN ou tunnel, faire du scraping non autorisé ou créer des comptes pour échapper aux sanctions ou aux limites.",
  "end": "Nous pouvons masquer ou supprimer des contenus et suspendre les comptes en infraction.",
  "accept": "J’accepte les règles",
  "leave": "Je refuse (se déconnecter)",
  "close": "Fermer",
  "err": "Enregistrement impossible"
 },
 "de": {
  "title": "Nutzungsregeln von Crix",
  "no": "Nicht erlaubt:",
  "items": [
   "Alles Illegale, auch dafür zu werben oder die Rechte anderer zu verletzen.",
   "Sexuelle Inhalte mit Minderjährigen oder Inhalte, die sie gefährden. Klarstellung: Satire, die Pädophilie verspottet oder kritisiert, oder die Kinder in groteske oder absurde Situationen versetzt (im Stil von South Park), gilt nicht als sexueller Inhalt mit Minderjährigen, solange sie sie nicht mit erotischer Absicht sexualisiert und keine sexuellen Handlungen mit Minderjährigen zeigt. Nicht sexuelle Nacktheit gezeichneter oder fiktiver minderjähriger Figuren (Cartoon, Satire oder Bildungsinhalte) zählt ebenfalls nicht; Nacktheit realer oder realistischer Minderjähriger (Fotos, Video oder realistische KI) ist nicht erlaubt. Die Bezeichnung „Satire“ rechtfertigt keine erotischen Inhalte.",
   "Intime Bilder ohne Einwilligung, echt oder gefälscht. Klarstellung: Eindeutig überzeichnete Karikaturen oder Parodien von Personen des öffentlichen Lebens, auch mit Nacktheit oder absurden intimen Situationen (wie bei South Park), sind erlaubt, da sie nicht mit einem echten Bild verwechselt werden können. Realistische Bilder oder Deepfakes sowie Bilder von Privatpersonen sind nicht erlaubt.",
   "Terrorismus, extreme Gewalt oder Inhalte, die Schaden anrichten sollen. Klarstellung: Das ist nur verboten, wenn es real ist (echter Terrorismus, echte Gewalt, Drohungen oder Aufrufe gegen reale Personen, Propaganda oder Anleitungen für echte Anschläge). Gewalt, Terrorismus und schwarzer Humor in Fiktion, Spielen, Zeichnungen oder Satire, die eindeutig zu nichts Realem aufrufen, sind erlaubt.",
   "Hass oder Belästigung gegen Personen oder Gruppen wegen ethnischer Herkunft, Religion, Geschlecht, sexueller Orientierung, Behinderung, Alter oder eines anderen geschützten Merkmals. Der Kontext zählt: Hass zu satirisieren oder zu kritisieren, um ihn anzuprangern, ist erlaubt, auch mit Stereotypen über die Gruppe oder anstößigen Witzen, solange sie Teil der Satire sind und der Aggressor das Ziel ist; ist das Ziel die Gruppe oder eine Person, nicht. Klarstellung: Absurder Humor, Satire oder Bildungsinhalte, die Themen über eine Gruppe behandeln, Wörter verwenden oder Stereotype zeigen, auch wenn sie anstößig sind, gelten nicht als Hass, es sei denn, sie fördern Hass, Belästigung, Gewalt oder Diskriminierung gegen diese Gruppe oder ihre Mitglieder. Die Parodie einer Berühmtheit oder Person des öffentlichen Lebens gilt, so anstößig sie auch sein mag, nicht als Hass, solange sie nicht zu realer Gewalt gegen diese Person aufruft.",
   "Betrug, schädliche Täuschung, Identitätsmissbrauch oder gefälschte Anmeldeseiten.",
   "Viren oder Schadcode.",
   "Werke oder Marken ohne Erlaubnis kopieren. Legale Parodie gilt nicht als Urheberrechtsverletzung: Parodieren ist erlaubt.",
   "Verkauf von Drogen, Waffen, Fälschungen oder anderen illegalen Waren sowie illegales Glücksspiel. Klarstellung: Der Verkauf fiktiver oder spielinterner Drogen oder Waffen ist erlaubt, solange damit nichts Echtes verkauft wird."
  ],
  "servers": "Auch der Missbrauch der Server ist verboten: sie angreifen oder überlasten, Limits oder Sicherheit umgehen, ohne Erlaubnis auf Schwachstellen testen, Kryptowährungen schürfen, sie als Proxy, VPN oder Tunnel nutzen, unerlaubtes Scraping oder Konten erstellen, um Sperren oder Limits zu umgehen.",
  "end": "Wir können Inhalte verbergen oder löschen und Konten sperren, die gegen die Regeln verstoßen.",
  "accept": "Ich akzeptiere die Regeln",
  "leave": "Ablehnen (abmelden)",
  "close": "Schließen",
  "err": "Speichern fehlgeschlagen"
 },
 "it": {
  "title": "Regole d’uso di Crix",
  "no": "Non è consentito:",
  "items": [
   "Nulla di illegale, incluso promuoverlo o violare i diritti altrui.",
   "Contenuti sessuali con minori o che li mettano a rischio. Precisazione: la satira che deride o critica la pedofilia, o che mette i bambini in situazioni grottesche o assurde (stile South Park), non conta come contenuto sessuale con minori, purché non li sessualizzi con intento erotico né mostri atti sessuali con minori. Nemmeno la nudità non sessuale di personaggi minori disegnati o fittizi (cartoni, satira o contenuti educativi) conta; la nudità di minori reali o realistici (foto, video o IA realistica) non è consentita. Chiamare qualcosa «satira» non giustifica contenuti erotici.",
   "Immagini intime senza consenso, reali o false. Precisazione: le caricature o parodie chiaramente esagerate di personaggi pubblici, anche con nudità o situazioni intime assurde (come fa South Park), sono consentite perché non possono essere scambiate per un'immagine reale. Le immagini realistiche o i deepfake, e quelle di persone private, non sono consentite.",
   "Terrorismo, violenza estrema o contenuti volti a causare danni. Precisazione: questo è vietato solo se è reale (terrorismo reale, violenza reale, minacce o istigazione contro persone reali, propaganda o istruzioni per compiere attacchi reali). La violenza, il terrorismo e l'umorismo nero nella finzione, nei giochi, nei disegni o nella satira, che chiaramente non istigano a nulla di reale, sono consentiti.",
   "Odio o molestie contro persone o gruppi per origine, religione, genere, orientamento sessuale, disabilità, età o altra caratteristica protetta. Il contesto conta: satireggiare o criticare l’odio per condannarlo è consentito, anche usando stereotipi sul gruppo o battute offensive, purché facciano parte della satira e il bersaglio sia l’aggressore; se il bersaglio è il gruppo o una persona, no. Chiarimento: l’umorismo assurdo, la satira o i contenuti educativi che trattano temi, usano parole o mostrano stereotipi su un gruppo, anche se offensivi, non sono considerati odio, a meno che non promuovano odio, molestie, violenza o discriminazione contro quel gruppo o i suoi membri. La parodia di una celebrità o di una figura pubblica, per quanto offensiva, non è considerata odio finché non incita alla violenza reale contro quella persona.",
   "Truffe, inganni dannosi, furto d’identità o false pagine di accesso.",
   "Virus o codice dannoso.",
   "Copiare opere o marchi senza permesso. La parodia legale non conta come violazione del diritto d’autore: parodiare è consentito.",
   "Vendere droga, armi, merce contraffatta o altri prodotti illegali, o gioco d’azzardo illegale. Chiarimento: vendere droghe o armi fittizie o di gioco è consentito, purché non serva a vendere qualcosa di reale."
  ],
  "servers": "Non è consentito neanche abusare dei server: attaccarli o sovraccaricarli, aggirare limiti o sicurezza, cercare vulnerabilità senza permesso, minare criptovalute, usarli come proxy, VPN o tunnel, fare scraping non autorizzato o creare account per eludere sanzioni o limiti.",
  "end": "Possiamo nascondere o eliminare contenuti e sospendere gli account che violano le regole.",
  "accept": "Accetto le regole",
  "leave": "Non accetto (esci)",
  "close": "Chiudi",
  "err": "Salvataggio non riuscito"
 }
};

  function show(mustAccept) {
    document.getElementById('crix-rules-box')?.remove();
    const L = TEXT[window.__crixLang] || TEXT.es;
    const bg = document.createElement('div');
    bg.className = 'no-i18n';
    bg.id = 'crix-rules-box';
    bg.dataset.lang = String(window.__crixLang);   // para re-renderizar si cambia el idioma con la ventana abierta
    bg.dataset.must = mustAccept ? '1' : '0';
    bg.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:16px';
    bg.innerHTML = '<div style="background:var(--bg2);color:var(--text);border:1px solid var(--border);border-radius:12px;padding:16px;width:100%;max-width:520px;max-height:85vh;overflow:auto;font-size:14px;line-height:1.5">' +
      '<div style="font-weight:800;font-size:18px">' + L.title + '</div><p><b>' + L.no + '</b></p><ol style="padding-left:20px">' +
      L.items.map(t => '<li>' + t + '</li>').join('') + '</ol><p>' + L.servers + '</p><p>' + L.end + '</p></div>';
    const box = bg.firstChild;
    const button = (text, cls, fn) => {
      const b = document.createElement('button');
      b.className = 'btn ' + cls; b.textContent = text; b.style.cssText = 'margin:0 8px 8px 0'; b.onclick = fn;
      box.appendChild(b); return b;
    };
    if (mustAccept) {
      const ok = button(L.accept, 'btn-p', async () => {
        ok.disabled = true;
        try {
          await apiRequest('/api/rules/accept', { method:'POST', body:{ version:VERSION } });
          ME.rulesAccepted = VERSION; bg.remove();
        } catch (e) { ok.disabled = false; showToast(e.message || L.err); }
      });
      button(L.leave, 'btn-g', () => { bg.remove(); logout(); });
    } else button(L.close, 'btn-g', () => bg.remove());
    document.body.appendChild(bg);
  }
  window.crixShowRules = () => show(false);

  // Cubre todas las formas de entrar (contraseña, Google, sesión guardada). Sin conexión no se pide: no se puede publicar.
  setInterval(() => {
    const open = document.getElementById('crix-rules-box');
    if (open && open.dataset.lang !== String(window.__crixLang)) { show(open.dataset.must === '1'); return; }
    if (typeof ME === 'undefined' || !ME || !DB.get('token') || !navigator.onLine) return;
    if (ME.rulesAccepted !== VERSION && !open) show(true);
  }, 1500);
})();
