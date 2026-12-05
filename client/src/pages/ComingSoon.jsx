export default function ComingSoon({ title, phase }) {
    return (
        <section>
            <h1>{title}</h1>
            <div className="card muted">
                {phase
                    ? `This page is built in Phase ${phase}.`
                    : 'This page does not exist.'}
            </div>
        </section>
    );
}
