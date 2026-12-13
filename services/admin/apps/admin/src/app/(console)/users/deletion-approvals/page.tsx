import Screen from '../../../../Screen'
export default function Page(props: { params: Promise<Record<string,string>> }) {
 return <Screen id="ADMIN-USER-007" params={props.params}/>
}
