// Adjacent live status supplies the localised label and step announcement.
export function showProgress(status, active, current, total) {
  let bar = status.previousElementSibling;
  if (!bar?.matches('.task-progress')) {
    if (!active) return;
    bar = document.createElement('progress');
    bar.className = 'task-progress';
    bar.setAttribute('aria-hidden', 'true');
    status.before(bar);
  }
  bar.hidden = !active;
  if (active && total > 0 && Number.isFinite(current)) {
    bar.max = total;
    bar.value = current;
  } else bar.removeAttribute('value');
}
