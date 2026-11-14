const status = document.getElementById('login-status');
const button = document.getElementById('login-discord');
const params = new URLSearchParams(location.search);
if (params.has('denied'))
  status.textContent = 'Acesso negado. Solicite ao dono um cargo autorizado e entre novamente.';
if (params.has('expired'))
  status.textContent = 'Sua sessão expirou ou precisa ser renovada. Entre novamente.';
button.onclick = async () => {
  button.disabled = true;
  status.textContent = 'Conectando ao Discord…';
  try {
    const response = await fetch('/auth/discord', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error ?? 'Não foi possível iniciar o login.');
    location.assign(data.url);
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
  }
};
