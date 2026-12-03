/** Workspace acknowledgements own the flag; activity only locks its presentation. */
export function mountSupervisorSwitch(document: Document, send: (message: unknown) => void) {
    const slot = document.querySelector('#supervisor-settings-slot');
    if (!slot) return;
    const button = document.createElement('button'); button.id = 'supervisor-enable'; button.type = 'button';
    const label = document.createElement('span'); label.textContent = 'Supervisor';
    const description = document.createElement('small'); description.id = 'supervisor-enable-description';
    description.textContent = 'Monitor subtasks and processes. Enabling may restart the idle OpenCode service. Locked while tasks are running.';
    label.append(description); button.append(label);
    button.setAttribute('role', 'switch'); button.setAttribute('aria-checked', 'false');
    button.setAttribute('aria-label', 'Supervisor'); button.setAttribute('aria-describedby', description.id);
    button.title = 'Enable task supervision'; button.hidden = true;
    slot.append(button);
    let enabled = false;
    let busy = false, pending = false;
    button.addEventListener('click', () => {
        if (button.disabled) return;
        pending = true; button.disabled = true;
        send({ type: 'setSupervisorEnabled', enabled: !enabled });
    });
    const update = (value: boolean, error?: string, acknowledged = true) => {
        enabled = value; if (acknowledged) pending = false; button.hidden = false; button.disabled = busy || pending;
        button.setAttribute('aria-checked', String(enabled));
        button.title = busy ? 'Supervisor settings are locked while tasks are running' : error || (enabled ? 'Disable task supervision' : 'Enable Supervisor and restart the idle GUI-owned OpenCode service');
    };
    return Object.assign(update, { setBusy(value: boolean) { busy = value; button.disabled = pending || busy;
        button.title = busy ? 'Supervisor settings are locked while tasks are running' : enabled ? 'Disable task supervision' : 'Enable Supervisor and restart the idle GUI-owned OpenCode service'; } });
}
