import { useEffect, useState } from 'react';
import { apiSend, apiUploadPdf } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { ErrorBox, Loading } from '../components/ui.jsx';

const SKILL_CATEGORIES = ['Salesforce Platform', 'Programming', 'Frontend', 'Integration', 'Automation', 'DevOps', 'Tools', 'Data', 'Other'];
const PROFICIENCY = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const WORK_MODES = ['Onsite', 'Hybrid', 'Remote'];

const listText = list => (list || []).join(', ');
const textList = text => text.split(',').map(item => item.trim()).filter(Boolean);

function toForm(candidate) {
    return {
        fullName: candidate.fullName || '',
        email: candidate.email || '',
        phone: candidate.phone || '',
        headline: candidate.headline || '',
        totalExperienceYears: candidate.totalExperienceYears ?? '',
        salesforceExperienceYears: candidate.salesforceExperienceYears ?? '',
        qualification: candidate.qualification || '',
        minLpa: candidate.expectedCtc?.minLpa ?? '',
        maxLpa: candidate.expectedCtc?.maxLpa ?? '',
        noticePeriodDays: candidate.noticePeriodDays ?? '',
        preferredLocations: listText(candidate.preferredLocations),
        preferredWorkModes: candidate.preferredWorkModes || []
    };
}

function toPayload(form) {
    const number = value => (value === '' || value === null ? undefined : Number(value));
    const payload = {
        fullName: form.fullName,
        email: form.email,
        phone: form.phone,
        headline: form.headline,
        totalExperienceYears: number(form.totalExperienceYears),
        salesforceExperienceYears: number(form.salesforceExperienceYears),
        qualification: form.qualification,
        noticePeriodDays: number(form.noticePeriodDays),
        preferredLocations: textList(form.preferredLocations),
        preferredWorkModes: form.preferredWorkModes
    };
    if (form.minLpa !== '' && form.maxLpa !== '') payload.expectedCtc = { minLpa: Number(form.minLpa), maxLpa: Number(form.maxLpa) };
    return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
}

export default function Profile() {
    const { data, error, loading, reload } = useApi('/candidate');
    const [form, setForm] = useState(null);
    const [status, setStatus] = useState(null);
    const [newSkill, setNewSkill] = useState({ name: '', category: 'Salesforce Platform', proficiency: 'Intermediate' });

    useEffect(() => {
        if (data?.candidate) setForm(toForm(data.candidate));
    }, [data]);

    if (loading && !data) return <Loading />;
    if (error) return <ErrorBox message={error} onRetry={reload} />;
    if (!form) return <Loading />;

    const field = key => ({
        value: form[key],
        onChange: event => setForm({ ...form, [key]: event.target.value })
    });

    const report = (result, success) => {
        setStatus(result.ok ? { ok: success } : { error: result.body.message || 'Request failed' });
        if (result.ok) reload();
    };

    const saveProfile = async event => {
        event.preventDefault();
        report(await apiSend('PUT', '/candidate', toPayload(form)), 'Profile saved. Jobs will be re-scored with the new profile.');
    };

    const addSkill = async event => {
        event.preventDefault();
        if (!newSkill.name.trim()) return;
        const result = await apiSend('POST', '/candidate/skills', newSkill);
        report(result, `Added ${newSkill.name}.`);
        if (result.ok) setNewSkill({ ...newSkill, name: '' });
    };

    const updateSkill = async (skill, changes) => report(await apiSend('PATCH', `/candidate/skills/${skill._id}`, changes), `Updated ${skill.name}.`);

    const removeSkill = async skill => {
        if (!window.confirm(`Remove ${skill.name} from your profile?`)) return;
        report(await apiSend('DELETE', `/candidate/skills/${skill._id}`), `Removed ${skill.name}.`);
    };

    const uploadCv = async event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        if (file.type !== 'application/pdf') return setStatus({ error: 'Please choose a PDF file.' });
        if (file.size > 5 * 1024 * 1024) return setStatus({ error: 'The CV must be 5 MB or smaller.' });
        report(await apiUploadPdf('/candidate/cv', file), `Uploaded ${file.name}.`);
    };

    const cv = data.candidate.cv;

    return (
        <section>
            <h1>Candidate profile</h1>
            <p className="muted">Matching uses only what is listed here. Changing experience, locations or skills re-scores your jobs.</p>

            {status?.ok && <div className="card notice good" role="status">{status.ok}</div>}
            {status?.error && <ErrorBox message={status.error} />}

            <form className="card form" onSubmit={saveProfile}>
                <h2>Details</h2>
                <div className="form-grid">
                    <label>Full name<input {...field('fullName')} /></label>
                    <label>Email<input type="email" {...field('email')} /></label>
                    <label>Phone<input {...field('phone')} /></label>
                    <label>Headline<input {...field('headline')} /></label>
                    <label>Total experience (years)<input type="number" min="0" max="50" step="0.1" required {...field('totalExperienceYears')} /></label>
                    <label>Salesforce experience (years)<input type="number" min="0" max="50" step="0.1" {...field('salesforceExperienceYears')} /></label>
                    <label>Qualification<input {...field('qualification')} /></label>
                    <label>Notice period (days)<input type="number" min="0" max="180" {...field('noticePeriodDays')} /></label>
                    <label>Expected CTC min (LPA)<input type="number" min="0" step="0.5" {...field('minLpa')} /></label>
                    <label>Expected CTC max (LPA)<input type="number" min="0" step="0.5" {...field('maxLpa')} /></label>
                    <label className="wide">Preferred locations (comma separated)<input {...field('preferredLocations')} placeholder="Jaipur, Ajmer, Remote India" /></label>
                </div>
                <fieldset className="filter-row">
                    <legend className="small muted">Work modes</legend>
                    {WORK_MODES.map(mode => (
                        <label key={mode} className="check">
                            <input
                                type="checkbox"
                                checked={form.preferredWorkModes.includes(mode)}
                                onChange={() => setForm({
                                    ...form,
                                    preferredWorkModes: form.preferredWorkModes.includes(mode)
                                        ? form.preferredWorkModes.filter(item => item !== mode)
                                        : [...form.preferredWorkModes, mode]
                                })}
                            />
                            {mode}
                        </label>
                    ))}
                </fieldset>
                <div><button type="submit" className="btn primary">Save profile</button></div>
            </form>

            <div className="card">
                <h2>CV</h2>
                {cv ? (
                    <p className="small">
                        <a href="/api/candidate/cv">{cv.fileName}</a> · {(cv.sizeBytes / 1024).toFixed(0)} KB · uploaded {new Date(cv.uploadedAt).toLocaleDateString('en-IN')}
                    </p>
                ) : (
                    <p className="muted small">No CV uploaded yet. It will be attached to HR emails in Phase 6.</p>
                )}
                <label className="btn file-btn">
                    {cv ? 'Replace CV (PDF, max 5 MB)' : 'Upload CV (PDF, max 5 MB)'}
                    <input type="file" accept="application/pdf" onChange={uploadCv} />
                </label>
            </div>

            <div className="card">
                <h2>Skills ({data.skills.length})</h2>
                <form className="filter-row" onSubmit={addSkill}>
                    <label>New skill<input value={newSkill.name} onChange={event => setNewSkill({ ...newSkill, name: event.target.value })} placeholder="e.g. Apex Testing" /></label>
                    <label>Category
                        <select value={newSkill.category} onChange={event => setNewSkill({ ...newSkill, category: event.target.value })}>
                            {SKILL_CATEGORIES.map(name => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                    <label>Proficiency
                        <select value={newSkill.proficiency} onChange={event => setNewSkill({ ...newSkill, proficiency: event.target.value })}>
                            {PROFICIENCY.map(name => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                    <button type="submit" className="btn primary align-end">Add skill</button>
                </form>

                <table className="data-table">
                    <thead><tr><th>Skill</th><th>Category</th><th>Proficiency</th><th className="num">Actions</th></tr></thead>
                    <tbody>
                        {data.skills.map(skill => (
                            <tr key={skill._id}>
                                <td>{skill.name}</td>
                                <td>{skill.category}</td>
                                <td>
                                    <select aria-label={`${skill.name} proficiency`} value={skill.proficiency} onChange={event => updateSkill(skill, { proficiency: event.target.value })}>
                                        {PROFICIENCY.map(name => <option key={name}>{name}</option>)}
                                    </select>
                                </td>
                                <td className="num"><button type="button" className="btn small" onClick={() => removeSkill(skill)}>Remove</button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
