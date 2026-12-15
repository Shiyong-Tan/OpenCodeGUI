/** Workspace acknowledgements own the flag; activity only locks its presentation. */
export function mountSupervisorSwitch(document: Document, send: (message: unknown) => void) {
    const slot = document.querySelector('#supervisor-settings-slot');
    if (!slot) return;
    const button = document.createElement('button'); button.id = 'supervisor-enable'; button.type = 'button';
    const label = document.createElement('span'); label.textContent = 'Supervisor';
    const description = document.createElement('small'); description.id = 'supervisor-enable-description';
    const help = 'Monitor subtasks and processes. Enabling may restart the idle OpenCode service. Locked while tasks are running.';
    description.textContent = help;
    label.append(description); button.append(label);
    button.setAttribute('role', 'switch'); button.setAttribute('aria-checked', 'false');
    button.setAttribute('aria-label', 'Supervisor'); button.setAttribute('aria-describedby', description.id);
    button.title = 'Enable task supervision'; button.hidden = true;
    slot.append(button);
    let enabled = false;
    let busy = false, pending = false;
    let lastError: string | undefined;
    const renderLock = () => {
        button.disabled = busy || pending;
        button.title = lastError || (busy ? 'Supervisor settings are locked while tasks are running' : enabled ? 'Disable task supervision' : 'Enable Supervisor and restart the idle GUI-owned OpenCode service');
    };
    button.addEventListener('click', () => {
        if (button.disabled) return;
        lastError = undefined; description.textContent = 'Checking service activity...';
        pending = true; button.disabled = true;
        send({ type: 'setSupervisorEnabled', enabled: !enabled });
    });
    const update = (value: boolean, error?: string, acknowledged = true) => {
        if (acknowledged) lastError = error;
        description.textContent = lastError || (pending && !acknowledged ? 'Checking service activity...' : help);
        enabled = value; if (acknowledged) pending = false; button.hidden = false; renderLock();
        button.setAttribute('aria-checked', String(enabled));
    };
    return Object.assign(update, { setBusy(value: boolean) { busy = value; renderLock(); } });
}
