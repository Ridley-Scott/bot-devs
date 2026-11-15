const login = document.getElementById('site-login');
const status = document.getElementById('site-status');
let csrf = '',
  authenticated = false;
async function call(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? 'Não foi possível concluir.');
  return data;
}
try {
  const info = await call('/site/info');
  document.getElementById('panel-link').href = info.panelUrl;
  const session = await call('/site/session');
  authenticated = session.authenticated;
  csrf = session.csrf ?? '';
  if (authenticated) {
    login.textContent = 'Sair da conta';
    status.textContent = 'Conta conectada · O acesso ao painel depende de autorização.';
  }
} catch {
  status.textContent = 'Atendimento no Discord: scott.d3v';
}
login.onclick = async () => {
  login.disabled = true;
  try {
    if (authenticated) {
      await call('/site/logout', { method: 'POST', body: '{}' });
      location.reload();
    } else {
      const data = await call('/site/login', { method: 'POST', body: '{}' });
      location.assign(data.url);
    }
  } catch (error) {
    status.textContent = error.message;
    login.disabled = false;
  }
};
document.getElementById('copy-contact').onclick = async () => {
  try {
    await navigator.clipboard.writeText('scott.d3v');
    document.getElementById('contact-status').textContent = 'Copiado! Procure scott.d3v no Discord.';
  } catch {
    document.getElementById('contact-status').textContent = 'Contato no Discord: scott.d3v';
  }
};
