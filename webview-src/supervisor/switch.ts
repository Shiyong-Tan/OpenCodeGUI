/** Workspace acknowledgements own the preference; only its pending request locks this control. */
export function mountSupervisorSwitch(document: Document, send: (message: unknown) => void) {
    const slot = document.querySelector('#supervisor-settings-slot');
    if (!slot) return;
    const button = document.createElement('button'); button.id = 'supervisor-enable'; button.type = 'button';
    const label = document.createElement('span'); label.textContent = 'Supervisor';
    const description = document.createElement('small'); description.id = 'supervisor-enable-description';
    const help = 'Monitor subtasks and processes. Turning off hides monitoring. Enabling may restart an idle OpenCode service.';
    description.textContent = help;
    label.append(description); button.append(label);
    button.setAttribute('role', 'switch'); button.setAttribute('aria-checked', 'false');
    button.setAttribute('aria-label', 'Supervisor'); button.setAttribute('aria-describedby', description.id);
    button.title = 'Enable task supervision'; button.hidden = true;
    slot.append(button);
    let enabled = false;
    let pending = false;
    let lastError: string | undefined;
    const renderLock = () => {
        button.disabled = pending;
        button.title = lastError || (enabled ? 'Disable task supervision display' : 'Enable Supervisor; restart the service only when idle');
    };
    button.addEventListener('click', () => {
        if (button.disabled) return;
        lastError = undefined; description.textContent = 'Updating Supervisor...';
        pending = true; button.disabled = true;
        send({ type: 'setSupervisorEnabled', enabled: !enabled });
    });
    const update = (value: boolean, error?: string, acknowledged = true) => {
        if (acknowledged) lastError = error;
        description.textContent = lastError || (pending && !acknowledged ? 'Updating Supervisor...' : help);
        enabled = value; if (acknowledged) pending = false; button.hidden = false; renderLock();
        button.setAttribute('aria-checked', String(enabled));
    };
    return update;
}
