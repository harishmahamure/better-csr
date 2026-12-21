const nav = document.querySelector('nav')
const menu = document.querySelector('#menu')
function toggle(open) {
  nav.classList.toggle('open', open)
  menu.setAttribute('aria-expanded', String(open))
  menu.textContent = open ? 'Close' : 'Menu'
}
menu.onclick = () => toggle(!nav.classList.contains('open'))
nav.onclick = (e) => {
  if (e.target.closest('a')) toggle(false)
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') toggle(false)
})
const topics = [...nav.querySelectorAll('a')]
nav.querySelector('input').oninput = (e) => {
  const value = e.target.value.trim().toLowerCase()
  for (const link of topics) link.hidden = !link.textContent.toLowerCase().includes(value)
}
for (const button of document.querySelectorAll('.cap button')) {
  button.onclick = async () => {
    const code = button.closest('.sample').querySelector('code')
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = 'Copied'
    } catch {
      window.getSelection().selectAllChildren(code)
      button.textContent = 'Selected'
    }
    setTimeout(() => (button.textContent = 'Copy'), 1600)
  }
}
function selectTopic() {
  for (const link of topics)
    link.classList.toggle('active', link.hash === (location.hash || '#top'))
}
addEventListener('hashchange', selectTopic)
selectTopic()
