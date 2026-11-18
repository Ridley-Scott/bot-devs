const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
const labels = {
  prompt: 'Prompt',
  snippet: 'Snippet',
  guide: 'Guia',
  app: 'Aplicativo',
  release: 'Versão / atualização',
  tutorial: 'Tutorial',
  resource: 'Recurso',
  announcement: 'Aviso',
  other: 'Texto',
};
const field = (form, label, n) => {
  const wrap = el('label', label);
  wrap.append(n);
  form.append(wrap);
  return n;
};
export function libraryMarkdown(text) {
  const root = el('div', null, 'library-markdown');
  const allLines = text.slice(0, 40000).split('\n');
  const limited = text.length > 40000 || allLines.length > 1000;
  const lines = allLines.slice(0, 1000);
  let code = null,
    list = null,
    paragraph = [];
  const flush = () => {
    if (paragraph.length) {
      root.append(el('p', paragraph.join('\n')));
      paragraph = [];
    }
    list = null;
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      flush();
      if (code) {
        code = null;
      } else {
        code = el('pre', null, 'library-code');
        root.append(code);
      }
      continue;
    }
    if (code) {
      code.append(document.createTextNode(line + '\n'));
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      root.append(el('h' + (heading[1].length + 2), heading[2]));
      continue;
    }
    const item = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (item) {
      if (paragraph.length) flush();
      if (!list) {
        list = el('ul');
        root.append(list);
      }
      list.append(el('li', item[1]));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    paragraph.push(line);
  }
  flush();
  if (limited)
    root.append(
      el(
        'p',
        'Prévia limitada a 40 mil caracteres e mil linhas. A aba Texto completo e o download contêm tudo.',
        'library-caption',
      ),
    );
  return root;
}

export async function showLibraryEditor({ post, root, base, api, demo, toast, dialog, onSaved, settings }) {
  const d = dialog(post ? 'Editar publicação' : 'Nova publicação');
  const objects = [];
  const originalClose = d.close;
  const close = () => {
    objects.forEach((u) => URL.revokeObjectURL(u));
    originalClose();
  };
  // Revoke temporary photo previews on every close route, including Escape.
  const dialogNode = d.content.closest('dialog');
  dialogNode.addEventListener('close', () => objects.forEach((u) => URL.revokeObjectURL(u)), { once: true });
  dialogNode.classList.add('library-editor-dialog');
  const form = el('form', null, 'library-editor');
  d.content.append(form);
  const fields = el('div', null, 'library-editor-fields'),
    preview = el('aside', null, 'library-composer-preview');
  form.append(fields, preview);
  preview.append(el('p', 'Prévia do Discord', 'library-caption'));
  const mock = el('article', null, 'library-discord-preview'),
    mockHeading = el('h3', 'Título da publicação'),
    mockText = el('p', 'Escreva seu texto ou importe um arquivo.'),
    mockPhotos = el('div', null, 'library-photo-grid'),
    mockFooter = el('small', 'O arquivo anexado sempre contém o texto completo.');
  const mockDetails = el('div', null, 'library-preview-details'),
    mockLink = el('span', 'Abrir recurso ↗', 'library-preview-resource');
  mock.append(mockHeading, mockDetails, mockText, mockPhotos, mockFooter, mockLink);
  preview.append(mock);
  preview.append(
    el(
      'p',
      'O cartão mostra somente a chamada curta. O prompt e os arquivos importados ficam no anexo, sem ocupar o chat.',
      'library-caption',
    ),
  );
  const title = field(fields, 'Título', el('input'));
  title.required = true;
  title.minLength = 3;
  title.maxLength = 120;
  title.value = post?.data.title ?? '';
  const row = el('div', null, 'library-editor-row');
  fields.append(row);
  const category = field(row, 'Categoria', el('select'));
  for (const [value, label] of Object.entries(labels)) category.append(new Option(label, value));
  category.value = post?.data.category ?? 'prompt';
  const format = field(row, 'Formato do arquivo', el('select'));
  format.append(new Option('Texto (.txt)', 'txt'), new Option('Markdown (.md)', 'md'));
  format.value = post?.data.format ?? 'txt';
  const summary = field(fields, 'Chamada curta no Discord', el('textarea'));
  summary.rows = 2;
  summary.maxLength = 400;
  summary.placeholder = 'Ex.: Jailbreak para Claude. Baixe o arquivo para ver o prompt completo.';
  summary.value = post?.data.summary ?? '';
  const discordStyle = field(fields, 'Apresentação no Discord', el('select'));
  discordStyle.append(
    new Option('Cartão compacto + arquivo completo (recomendado)', 'card'),
    new Option('Mostrar o conteúdo na mensagem', 'full'),
  );
  discordStyle.value = post?.data.discordStyle ?? 'card';
  const metadata = el('div', null, 'library-editor-row');
  fields.append(metadata);
  const project = field(metadata, 'Projeto / aplicativo', el('input'));
  project.maxLength = 80;
  project.value = post?.data.project ?? '';
  const version = field(metadata, 'Versão', el('input'));
  version.maxLength = 40;
  version.placeholder = 'Ex.: 1.2.0';
  version.value = post?.data.version ?? '';
  const platform = field(metadata, 'Plataforma', el('select'));
  for (const [v, l] of Object.entries({
    '': 'Não se aplica',
    windows: 'Windows',
    linux: 'Linux',
    macos: 'macOS',
    android: 'Android',
    ios: 'iOS',
    web: 'Web',
    'cross-platform': 'Multiplataforma',
    other: 'Outra',
  }))
    platform.append(new Option(l, v));
  platform.value = post?.data.platform ?? '';
  const url = field(metadata, 'Link do projeto ou recurso · HTTPS', el('input'));
  url.type = 'url';
  url.maxLength = 1500;
  url.placeholder = 'https://';
  url.value = post?.data.url ?? '';
  const tags = field(fields, 'Tags · separadas por vírgula', el('input'));
  tags.value = post?.data.tags.join(', ') ?? '';
  tags.placeholder = 'Ex.: modelos, pesquisa, comunidade';
  const importBox = el('div', null, 'library-import-box');
  fields.append(importBox);
  const files = field(importBox, 'Importar TXT ou Markdown', el('input'));
  files.type = 'file';
  files.accept = '.txt,.md,text/plain,text/markdown';
  files.multiple = true;
  importBox.append(
    el(
      'small',
      'Até 4 arquivos de 256 KiB. O conteúdo é incluído por inteiro, sem substituir o que você já escreveu.',
    ),
  );
  const body = field(fields, 'Conteúdo completo', el('textarea'));
  body.required = true;
  body.rows = 13;
  body.maxLength = 1_000_000;
  body.value = post?.data.body ?? '';
  body.placeholder = 'Escreva aqui ou importe seus arquivos…';
  const count = el('small', '', 'library-character-count');
  fields.append(count);
  const photoBox = el('div', null, 'library-import-box');
  fields.append(photoBox);
  const photos = field(photoBox, 'Fotos opcionais', el('input'));
  photos.type = 'file';
  photos.accept = 'image/png,image/jpeg,image/webp,image/gif';
  photos.multiple = true;
  photoBox.append(
    el('small', 'Até 2 fotos e 8 MB no total. As fotos são otimizadas; GIFs usam a primeira imagem.'),
  );
  let chosenPhotos = [],
    preparedImages;
  const remove = el('input');
  remove.type = 'checkbox';
  if (post?.data.images?.length) {
    const check = el(
      'label',
      `${post.data.images.length} foto(s) salva(s) · remover fotos atuais`,
      'library-check',
    );
    check.prepend(remove);
    photoBox.append(check);
  }
  const publishing = el('div', null, 'library-publish-choice');
  fields.append(publishing);
  const publish = el('input');
  publish.type = 'checkbox';
  publish.checked = !post || post.delivery?.status === 'SENT';
  const check = el('label', 'Publicar também no Discord', 'library-check');
  check.prepend(publish);
  publishing.append(check);
  const channel = field(publishing, 'Canal de destino no Discord', el('select'));
  channel.append(new Option('Selecione o canal…', ''));
  for (const c of (settings?.channels ?? []).filter((c) => c.type === 0))
    channel.append(new Option(`# ${c.name}`, c.id));
  const boundChannel = post?.data.channelId;
  if (boundChannel && ![...channel.options].some((o) => o.value === boundChannel))
    channel.append(new Option('Canal original', boundChannel));
  channel.value = boundChannel || settings?.categoryChannels?.[category.value] || settings?.channelId || '';
  channel.disabled = false;
  publishing.append(
    el(
      'p',
      boundChannel
        ? 'No mesmo canal, atualiza a mensagem. Em outro canal, republica e preserva a anterior.'
        : 'Escolha aqui o destino. Canais fora dos padrões exigem sua permissão de enviar mensagens.',
      'library-caption',
    ),
  );
  const attachFile = el('input');
  attachFile.type = 'checkbox';
  attachFile.checked = post?.data.attachFile !== false;
  const attachLabel = el('label', 'Anexar também o texto completo em TXT / MD', 'library-check');
  attachLabel.prepend(attachFile);
  publishing.append(attachLabel);
  publishing.append(el('small', 'Textos acima do limite de uma mensagem sempre incluem o arquivo completo.'));
  category.addEventListener('change', () => {
    if (!post)
      channel.value = settings?.categoryChannels?.[category.value] || settings?.channelId || channel.value;
    previewUpdate();
  });
  const footer = el('div', null, 'library-editor-footer');
  fields.append(footer);
  const cancel = el('button', 'Cancelar', 'button ghost');
  cancel.type = 'button';
  cancel.onclick = close;
  const submit = el('button', '', 'button accent');
  submit.type = 'submit';
  footer.append(cancel, submit);
  function previewUpdate() {
    mockDetails.replaceChildren();
    for (const [label, value] of [
      ['Projeto', project.value],
      ['Versão', version.value],
      ['Plataforma', platform.selectedOptions[0]?.textContent],
    ])
      if (value && value !== 'Não se aplica') mockDetails.append(el('small', `${label}: ${value}`));
    mockLink.hidden = !url.value;
    mockHeading.textContent = title.value || 'Título da publicação';
    const compact = discordStyle.value === 'card';
    mockText.textContent = compact
      ? summary.value ||
        `${category.value === 'prompt' ? 'Material de jailbreak / prompt da comunidade.' : 'Material compartilhado com a comunidade.'} Baixe o arquivo ${format.value.toUpperCase()} para acessar o conteúdo completo.`
      : body.value.length > 3000
        ? body.value.slice(0, 2960) + '\n\nConteúdo completo em anexo.'
        : body.value || 'Escreva seu texto ou importe um arquivo.';
    attachFile.disabled = compact;
    mockFooter.textContent = `${labels[category.value]}${version.value ? ' · v' + version.value : ''}${compact || attachFile.checked || body.value.length > 3000 ? ' · ' + format.value.toUpperCase() + ' completo em anexo' : ''}`;
    channel.required = publish.checked;
    channel.parentElement.hidden = !publish.checked;
    count.textContent = `${new Intl.NumberFormat('pt-BR').format(body.value.length)} caracteres`;
    submit.textContent = publish.checked
      ? post
        ? 'Salvar e atualizar no Discord'
        : 'Salvar e publicar no Discord'
      : post
        ? 'Salvar alterações'
        : 'Salvar na biblioteca';
  }
  for (const n of [
    title,
    body,
    format,
    category,
    publish,
    project,
    version,
    platform,
    url,
    attachFile,
    summary,
    discordStyle,
  ])
    n.addEventListener('input', previewUpdate);
  function updatePhotos() {
    mockPhotos.replaceChildren();
    objects.splice(0).forEach((u) => URL.revokeObjectURL(u));
    if (!chosenPhotos.length && !remove.checked) {
      for (let index = 0; index < (post?.data.images?.length ?? 0); index++) {
        const img = el('img');
        img.src = `${base}/${post.key}/images/${index}`;
        img.alt = `Foto ${index + 1} da publicação`;
        mockPhotos.append(img);
      }
    }
    for (const file of chosenPhotos) {
      const url = URL.createObjectURL(file);
      objects.push(url);
      const img = el('img');
      img.src = url;
      img.alt = file.name;
      mockPhotos.append(img);
    }
  }
  photos.onchange = () => {
    try {
      const selected = [...photos.files];
      if (
        selected.length > 2 ||
        selected.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024 ||
        selected.some((f) => !/^image\/(png|jpeg|webp|gif)$/.test(f.type))
      )
        throw Error('Escolha até 2 fotos PNG, JPG, WebP ou GIF, com no máximo 8 MB no total.');
      chosenPhotos = selected;
      preparedImages = undefined;
      d.error.textContent = '';
      updatePhotos();
    } catch (error) {
      photos.value = '';
      chosenPhotos = [];
      preparedImages = undefined;
      updatePhotos();
      d.error.textContent = error.message;
    }
  };
  remove.onchange = updatePhotos;
  files.onchange = async () => {
    submit.disabled = true;
    try {
      const chosen = [...files.files];
      if (chosen.length > 4 || chosen.some((f) => f.size > 262144 || !/\.(txt|md)$/i.test(f.name)))
        throw Error('Escolha até 4 TXT ou MD de 256 KiB cada.');
      const texts = [];
      for (const file of chosen) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const text = new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : 'utf-8', {
          fatal: true,
        }).decode(bytes);
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))
          throw Error('O arquivo contém dados binários.');
        texts.push(`--- ${file.name} ---\n${text}`);
      }
      const next = [body.value, ...texts].filter(Boolean).join('\n\n');
      if (new TextEncoder().encode(next).byteLength > 1_000_000)
        throw Error('O conteúdo total excede 1 MB. Divida em mais publicações.');
      body.value = next;
      if (chosen.some((f) => /\.md$/i.test(f.name))) format.value = 'md';
      d.error.textContent = '';
      previewUpdate();
    } catch (error) {
      d.error.textContent = error.message;
    } finally {
      submit.disabled = false;
      files.value = '';
    }
  };
  const readPhoto = (file) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve({ name: file.name, data: r.result });
      r.onerror = () => reject(Error('Não foi possível ler a foto.'));
      r.readAsDataURL(file);
    });
  let requestId = crypto.randomUUID();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (demo) return toast('Demonstração somente para leitura.');
    submit.disabled = true;
    d.error.textContent = '';
    try {
      if (new TextEncoder().encode(body.value).byteLength > 1_000_000) throw Error('O texto excede 1 MB.');
      if (publish.checked && !channel.value)
        throw Error('Selecione o canal de destino para publicar no Discord.');
      const draft = {
        project: project.value,
        version: version.value,
        platform: platform.value,
        url: url.value,
        attachFile: attachFile.checked,
        summary: summary.value,
        discordStyle: discordStyle.value,
        title: title.value,
        body: body.value,
        category: category.value,
        format: format.value,
        tags: tags.value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      };
      if (chosenPhotos.length && !preparedImages)
        preparedImages = await Promise.all(chosenPhotos.map(readPhoto));
      const payload = {
        draft,
        publishToDiscord: publish.checked,
        ...(publish.checked ? { channelId: channel.value } : {}),
        ...(chosenPhotos.length ? { images: preparedImages } : remove.checked ? { images: [] } : {}),
      };
      if (!post) payload.requestId = requestId;
      const result = await api(post ? `${base}/${post.key}` : base, {
        method: post ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      close();
      toast(
        result.publicationWarning ||
          (result.delivery?.status === 'SENT'
            ? 'Publicado no Discord e salvo na biblioteca.'
            : publish.checked
              ? 'Salvo. Acompanhe o envio ao Discord pela publicação.'
              : 'Publicação salva na biblioteca.'),
      );
      await onSaved(result.key);
    } catch (error) {
      d.error.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  };
  previewUpdate();
  updatePhotos();
}
