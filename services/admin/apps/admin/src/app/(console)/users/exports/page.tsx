import Screen from '../../../../Screen'
export default function Page(props: { params: Promise<Record<string,string>> }) {
 return <Screen id="ADMIN-USER-010" params={props.params}/>
}
