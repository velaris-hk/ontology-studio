import { useEffect, useState } from 'react'
import { LanguageSwitch } from './i18n/language-switch.tsx'
import { language } from './i18n/locale.ts'
import './studio-login.css'

const label = (zh: string, en: string) => language() === 'en' ? en : zh

async function post(operation: 'captcha' | 'login', body: object) {
  const result = await fetch('/organization/' + operation, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(28000),
  })
  const data = await result.json()
  if (!result.ok) {
    if (language() !== 'en' && result.status < 500 && data.error) throw Error(data.error)
    if (result.status === 403) throw Error('This account cannot access this workspace.')
    if (result.status === 429) throw Error('Too many attempts. Try again later.')
    if (result.status < 500) throw Error('Check your username, password and verification code.')
    throw Error()
  }
  return data
}

export function StudioLogin() {
  const [challenge, setChallenge] = useState<{ checkKey: string; image: string }>()
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [refreshing, setRefreshing] = useState(true)
  function refresh(message = '') {
    setChallenge(undefined)
    setNotice(message)
    setRefreshing(true)
    setAttempt((i) => i + 1)
  }
  useEffect(() => {
    let active = true
    void post('captcha', {}).then((data) => {
      if (active) setChallenge(data)
    }).catch(() => {
      if (active) setNotice(label('验证码加载失败，请重新获取。', 'Cannot load the verification code. Please retry.'))
    }).finally(() => {
      if (active) setRefreshing(false)
    })
    return () => { active = false }
  }, [attempt])
  const retry = label('更换验证码', 'Refresh verification code')
  return (
    <main className="studio-login">
      <form method="post" onSubmit={async (event) => {
        event.preventDefault()
        if (!challenge || pending || refreshing) return
        const form = event.currentTarget
        const fields = new FormData(form)
        setPending(true)
        setNotice('')
        try {
          const data = await post('login', {
            username: String(fields.get('username')).trim(), password: fields.get('password'),
            captcha: fields.get('captcha'), checkKey: challenge.checkKey,
          })
          if (!data.ok) throw Error()
          form.reset()
          sessionStorage.removeItem('workspace')
          location.replace('/?org-entry=1' + location.hash)
        } catch (e) {
          const password = form.elements.namedItem('password') as HTMLInputElement
          password.value = ''
          password.focus()
          refresh(e instanceof Error && /^[一-龥]|^(Check your|This account|Too many)/.test(e.message)
            ? e.message : label('暂时无法登录，请稍后再试。', 'Unable to sign in. Try again later.'))
          setPending(false)
        }
      }}>
        <div className="studio-login-brand"><img width="36" height="36" alt="" src="/icon.svg" />Ontology Studio<LanguageSwitch /></div>
        <h1>{label('登录本体工作台', 'Sign in to Ontology Studio')}</h1>
        <label>{label('账号', 'Username')}
          <input name="username" required autoComplete="username" maxLength={128} autoCapitalize="none" spellCheck={false} />
        </label>
        <label>{label('密码', 'Password')}
          <input name="password" type="password" required autoComplete="current-password" maxLength={512} />
        </label>
        <div className="studio-challenge">
          <label>{label('验证码', 'Verification code')}
            <input key={attempt} name="captcha" autoComplete="off" required autoCapitalize="none" spellCheck={false} pattern="[A-Za-z0-9]{4}" maxLength={4} />
          </label>
          <button type="button" title={retry} aria-label={retry} onClick={() => refresh()} disabled={pending || refreshing}>
            {challenge ? <img src={challenge.image} alt={label('图形验证码', 'Verification code')} /> : refreshing ? '…' : label('重新获取', 'Retry')}
          </button>
        </div>
        {notice && <div role="alert">{notice}</div>}
        <button className="primary" type="submit" disabled={pending || !challenge}>
          {pending ? label('正在登录…', 'Signing in…') : label('登录', 'Sign in')}
        </button>
      </form>
    </main>
  )
}
