(function () {
  'use strict';

  let configRequest;
  let authorization;
  let credentialRequest;

  function getSiteConfig() {
    if (!configRequest) {
      configRequest = fetch('/api/config').then(function (response) {
        if (!response.ok) throw new Error('config unavailable');
        return response.json();
      }).then(function (config) { return config || {}; });
    }
    return configRequest;
  }

  function requestCredentials(message) {
    if (!credentialRequest) {
      credentialRequest = showCredentialsDialog(message).then(function (credentials) {
        authorization = credentials;
        return credentials;
      }).finally(function () { credentialRequest = undefined; });
    }
    return credentialRequest;
  }

  function showCredentialsDialog(message) {
    return new Promise(function (resolve, reject) {
      const dialog = document.createElement('dialog');
      dialog.className = 'upload-auth';
      dialog.setAttribute('aria-labelledby', 'upload-auth-title');
      dialog.innerHTML = `
        <style>
          .upload-auth { margin: auto; width: min(24rem, calc(100% - 2rem)); box-sizing: border-box; padding: 1.5rem; border: 0; border-radius: .75rem; color: #263248; background: #fff; font: 16px system-ui, sans-serif; }
          .upload-auth::backdrop { background: #17233888; }
          .upload-auth h2 { margin: 0 0 1rem; font-size: 1.2rem; }
          .upload-auth label { display: block; margin: .75rem 0 .3rem; }
          .upload-auth input { display: block; width: 100%; box-sizing: border-box; padding: .55rem; border: 1px solid #aab7c8; border-radius: .35rem; font: inherit; }
          .upload-auth p { margin: .75rem 0 0; }
          .upload-auth [role=alert] { color: #a42732; }
          .upload-auth [hidden] { display: none; }
          .upload-auth .actions { display: flex; gap: .65rem; justify-content: flex-end; margin-top: 1.25rem; }
          .upload-auth button { border: 0; border-radius: .35rem; padding: .5rem 1rem; font: inherit; cursor: pointer; }
          .upload-auth button[type=submit] { background: #146dc8; color: #fff; }
        </style>
        <form method="dialog">
          <h2 id="upload-auth-title">上传验证</h2>
          <p>可使用上传账号或管理员账号。</p>
          <label for="upload-username">上传账号</label>
          <input id="upload-username" name="username" autocomplete="username" pattern="[^:]+" required autofocus>
          <label for="upload-password">上传密码</label>
          <input id="upload-password" name="password" type="password" autocomplete="current-password" required>
          <p role="alert" hidden></p>
          <div class="actions">
            <button type="button">取消</button>
            <button type="submit">继续上传</button>
          </div>
        </form>`;

      const form = dialog.querySelector('form');
      const notice = dialog.querySelector('[role=alert]');
      notice.textContent = message;
      notice.hidden = !message;
      let credentials;

      form.addEventListener('submit', function () {
        const data = new FormData(form);
        const bytes = new TextEncoder().encode(data.get('username') + ':' + data.get('password'));
        const token = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        credentials = { header: 'Basic ' + token };
      });
      form.querySelector('button[type=button]').addEventListener('click', function () { dialog.close(); });
      dialog.addEventListener('close', function () {
        form.reset();
        dialog.remove();
        if (credentials) resolve(credentials);
        else reject(new DOMException('已取消上传。', 'AbortError'));
      }, { once: true });

      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  function sendUpload(data, credentials, onProgress) {
    return new Promise(function (resolve, reject) {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/upload');
      xhr.responseType = 'json';
      xhr.setRequestHeader('X-Upload-Client', 'web');
      if (credentials) xhr.setRequestHeader('Authorization', credentials.header);

      if (onProgress) {
        xhr.upload.onprogress = function (event) {
          if (event.lengthComputable && event.total) {
            onProgress(Math.round(event.loaded / event.total * 100));
          }
        };
      }

      xhr.onload = function () { resolve(xhr); };
      xhr.onerror = function () { reject(new Error('网络错误，请检查连接后重试。')); };
      xhr.send(data);
    });
  }

  function uploadResult(xhr) {
    const data = xhr.response;
    if (xhr.status === 200 && typeof data?.[0]?.src === 'string' && data[0].src.startsWith('/file/')) {
      return data[0].src;
    }
    if (xhr.status === 413) throw new Error('文件超出上传大小限制。');
    if (xhr.status === 429) throw new Error('上传过于频繁，请稍后重试。');
    if (typeof data?.error === 'string') throw new Error(data.error.slice(0, 240));
    throw new Error(xhr.status === 200 ? '上传接口未返回文件链接。' : 'HTTP ' + xhr.status);
  }

  async function uploadFile(file, onProgress) {
    const config = await getSiteConfig().catch(function () { return {}; });
    let credentials = authorization;
    if (!credentials && config.uploadRequiresAuth) credentials = await requestCredentials('');

    const data = new FormData();
    data.append('file', file);

    let response = await sendUpload(data, credentials, onProgress);
    while (response.status === 401) {
      // A late response from another file must not discard newer credentials.
      if (authorization === credentials) authorization = undefined;
      const message = credentials ? '上传账号或密码错误，请重试。' : '';
      credentials = authorization || await requestCredentials(message);
      response = await sendUpload(data, credentials, onProgress);
    }
    return uploadResult(response);
  }

  window.telegraphUpload = { getSiteConfig, uploadFile };
})();
